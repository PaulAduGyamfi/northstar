import {
  type Db,
  readTailoredResumes,
  readUsableTailoredResume,
  setJobField,
  setKillSwitch,
  setResumeChoices,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId, type PolicyRule } from "@northstar/domain";
import { type CallRecord, HeldBack, type MessagesClient } from "@northstar/llm";
import {
  type MasterResume,
  type TailorJob,
  type TailorRunDeps,
  tailorResume,
} from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_TAILOR_REWORDS_PER_DAY, pipelinePorts, tailorRewordPort } from "./wiring.js";

// The tailor step's model rewording (NS-187) through the worker's own wiring, on PGlite: the real
// gateway, guard and spend meter, with a fake Claude client. Invented people and jobs only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
});
afterEach(() => close());

const llm = { llm: { apiKey: "test-key" }, budget: { dailyUsd: null, monthlyUsd: null } };

const master: MasterResume = {
  roles: [
    {
      id: "role-1",
      employer: "Example Payments",
      title: "Software Engineer",
      startMonth: "2021-03",
      endMonth: null,
      isCurrent: true,
    },
  ],
  education: [],
  atoms: [
    {
      id: "atom-1",
      roleId: "role-1",
      what: "Made payment retries idempotent",
      how: ["Go"],
      sourceQuote: "• Made payment retries idempotent in Go.",
    },
  ],
  skills: ["Go"],
};
const job: TailorJob = { title: "Backend Engineer", requirements: ["Go"], niceToHaves: [] };

describe("tailorRewordPort", () => {
  it("asks Claude nothing while agent:resume-tailor is paused, so the tailor keeps its own resume", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:resume-tailor",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!switched.ok) throw new Error(switched.error.kind);
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("the client must not be called");
      },
    };
    const reword = tailorRewordPort(db, llm, client)(candidateId);
    const outcome = await reword(master, job, 1).then(
      () => "answered",
      (error: unknown) => (error instanceof HeldBack ? "held_back" : "other"),
    );
    expect([outcome, calls]).toEqual(["held_back", 0]);
  });

  it("asks Claude once when the switch is on", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("no answer");
      },
    };
    const reword = tailorRewordPort(db, llm, client)(candidateId);
    await reword(master, job, 1).catch(() => undefined);
    expect(calls).toBe(1);
  });

  it("asks Claude nothing once the day's rewordings are used up, and says capped", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("the client must not be called");
      },
    };
    const used = async () => MAX_TAILOR_REWORDS_PER_DAY;
    const reword = tailorRewordPort(db, llm, client, used)(candidateId);
    expect([await reword(master, job, 1), calls]).toEqual(["capped", 0]);
  });

  it("asks Claude while one rewording is left today", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("no answer");
      },
    };
    const oneLeft = async () => MAX_TAILOR_REWORDS_PER_DAY - 1;
    const reword = tailorRewordPort(db, llm, client, oneLeft)(candidateId);
    await reword(master, job, 1).catch(() => undefined);
    expect(calls).toBe(1);
  });
});

describe("the tailor step's rewording while an auto-approve rule is saved (NS-187 slice 2)", () => {
  const temporal = () => {
    throw new Error("the tailor step never reaches Temporal");
  };
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  let jobId: string;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    const seeded = await seedApplication(testDb, "queued");
    candidate = CandidateId.parse(seeded.candidateId);
    jobId = seeded.jobId;
  });
  afterEach(() => close());

  const packageRule: PolicyRule = {
    name: "Strong matches",
    kind: "application_package",
    minFit: 80,
    allowHighConfidenceAnswers: false,
    maxFreeTextWords: 50,
  };
  const prepRule: PolicyRule = { name: "Interview prep time", kind: "prep_plan" };

  // Paul pauses the built-in "Your profile only" rule (ADR-0050), the one way to turn rewording on.
  const pauseProfile = async () => {
    const paused = await setKillSwitch(testDb, {
      candidateId: candidate,
      subsystem: "agent:profile-send",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!paused.ok) throw new Error(paused.error.kind);
  };

  // How often the tailor step bound the rewording for a candidate, given the saved rules.
  const bindings = async (rules: PolicyRule[]): Promise<number> => {
    let bound = 0;
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      null,
      {},
      {
        reword: () => {
          bound += 1;
          return async () => "capped";
        },
        rules: async () => rules,
      },
    );
    await ports.tailor(candidate, jobId);
    return bound;
  };

  it("never binds the rewording while an application rule is saved", async () => {
    expect(await bindings([packageRule])).toBe(0);
  });

  it("binds nothing while the built-in profile rule is on, as it is by default (NS-422)", async () => {
    expect(await bindings([])).toBe(0);
  });

  it("binds it once Paul pauses the profile rule, with no rule saved or only one for another kind", async () => {
    await pauseProfile();
    expect([await bindings([]), await bindings([prepRule])]).toEqual([1, 1]);
  });

  it("binds nothing while agent:resume-tailor is paused, so no stored rewording is reused", async () => {
    await pauseProfile();
    const paused = await setKillSwitch(testDb, {
      candidateId: candidate,
      subsystem: "agent:resume-tailor",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!paused.ok) throw new Error(paused.error.kind);
    expect(await bindings([])).toBe(0);
  });

  it("stores one version and asks Claude once when the same page is tailored twice", async () => {
    // Rewording is opt-in (NS-422): Paul pauses the built-in profile rule first.
    await pauseProfile();
    await writeProfileImport(testDb, {
      candidateId: candidate,
      fileName: "resume.txt",
      textSha256: "f".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: {
        roles: [
          {
            key: "r1",
            employer: "Example Corp",
            title: "Engineer",
            startMonth: "2020-01",
            endMonth: null,
            current: true,
          },
        ],
        education: [],
        atoms: [1, 2].map((n) => ({
          roleKey: "r1",
          what: `Synthetic achievement ${n}`,
          how: ["Go"],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: `Did synthetic thing number ${n} in Go.`,
          evidenceLink: null,
        })),
        skills: ["Go"],
        certifications: [],
        links: [],
      },
    });
    // Setting the title through Paul's own edit path makes the seeded job ready.
    const ready = await setJobField(testDb, {
      candidateId: candidate,
      jobId,
      field: "title",
      value: "Backend Engineer",
    });
    if (!ready.ok || ready.value.status !== "ready") throw new Error("job not ready");
    let calls = 0;
    // A rewording as the model might give it: the page's own lines, "in Go" read "with Go".
    const reword: NonNullable<TailorRunDeps["reword"]> = async (master, job, maxLines) => {
      calls += 1;
      const base = tailorResume(master, job, { maxLines });
      return {
        kind: "model",
        resume: {
          ...base,
          sections: base.sections.map((s) => ({
            ...s,
            lines: s.lines.map((l) => ({ ...l, text: l.text.replace(" in Go", " with Go") })),
          })),
        },
        record: {} as CallRecord,
      };
    };
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      null,
      {},
      {
        reword: () => reword,
        rules: async () => [],
      },
    );
    const first = await ports.tailor(candidate, jobId);
    const second = await ports.tailor(candidate, jobId);
    const rows = await readTailoredResumes(testDb, candidate, jobId);
    expect([first, second, rows.length, calls]).toEqual([
      { kind: "tailored", saved: true },
      { kind: "tailored", saved: false },
      1,
      1,
    ]);
  });

  it("answers refused with only the code invalid_resume and stores nothing when the page fails its check (NS-374 R10)", async () => {
    await writeProfileImport(testDb, {
      candidateId: candidate,
      fileName: "resume.txt",
      textSha256: "e".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: {
        roles: [
          {
            key: "r1",
            employer: "Example Corp",
            title: "Engineer",
            startMonth: "2020-01",
            endMonth: null,
            current: true,
          },
        ],
        education: [],
        // An Arabic-Indic digit the validator refuses: only 0-9 may stand for a number.
        atoms: [
          {
            roleKey: "r1",
            what: "Synthetic achievement",
            how: ["Go"],
            impact: null,
            scope: null,
            startMonth: null,
            endMonth: null,
            sourceQuote: "Did a synthetic thing in Go \u0663 times.",
            evidenceLink: null,
          },
        ],
        skills: ["Go"],
        certifications: [],
        links: [],
      },
    });
    const ready = await setJobField(testDb, {
      candidateId: candidate,
      jobId,
      field: "title",
      value: "Backend Engineer",
    });
    if (!ready.ok || ready.value.status !== "ready") throw new Error("job not ready");
    const ports = pipelinePorts(testDb, temporal, undefined, null, {}, {});
    const result = await ports.tailor(candidate, jobId);
    const rows = await readTailoredResumes(testDb, candidate, jobId);
    // The refusal is recorded (NS-403), so the package step stops instead of using an older page.
    const usable = await readUsableTailoredResume(testDb, candidate, jobId);
    expect([result, rows.length, usable]).toEqual([
      { kind: "refused", reason: "invalid_resume" },
      0,
      { kind: "refused" },
    ]);
  });

  it("applies Paul's stored choices when the pipeline tailors the job, and asks Claude nothing (NS-413)", async () => {
    await writeProfileImport(testDb, {
      candidateId: candidate,
      fileName: "resume.txt",
      textSha256: "d".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: {
        roles: [
          {
            key: "r1",
            employer: "Example Corp",
            title: "Engineer",
            startMonth: "2020-01",
            endMonth: null,
            current: true,
          },
        ],
        education: [],
        atoms: [1, 2].map((n) => ({
          roleKey: "r1",
          what: `Synthetic achievement ${n}`,
          how: ["Go"],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: `Did synthetic thing number ${n} in Go.`,
          evidenceLink: null,
        })),
        skills: ["Go"],
        certifications: [],
        links: [],
      },
    });
    const ready = await setJobField(testDb, {
      candidateId: candidate,
      jobId,
      field: "title",
      value: "Backend Engineer",
    });
    if (!ready.ok || ready.value.status !== "ready") throw new Error("job not ready");
    let calls = 0;
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      null,
      {},
      {
        reword: () => async () => {
          calls += 1;
          return "capped";
        },
        rules: async () => [],
      },
    );
    await ports.tailor(candidate, jobId);
    const atomsOf = (resume: Record<string, unknown> | undefined): string[] =>
      ((resume?.sections ?? []) as { lines: { atomIds: string[] }[] }[]).flatMap((sec) =>
        sec.lines.flatMap((l) => l.atomIds),
      );
    const [first] = await readTailoredResumes(testDb, candidate, jobId);
    const [leftOut] = atomsOf(first?.resume);
    if (leftOut === undefined) throw new Error("no line");
    const chosen = await setResumeChoices(testDb, {
      candidateId: candidate,
      jobId,
      keep: [],
      leaveOut: [leftOut],
      dropSkillSha256: [],
    });
    if (!chosen.ok) throw new Error(chosen.error.kind);
    const before = calls;
    await ports.tailor(candidate, jobId);
    const [newest] = await readTailoredResumes(testDb, candidate, jobId);
    expect([
      atomsOf(newest?.resume).includes(leftOut),
      atomsOf(newest?.resume).length,
      calls,
    ]).toEqual([false, 1, before]);
  });
});
