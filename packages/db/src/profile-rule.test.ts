import { randomUUID } from "node:crypto";
import { CandidateId, PROFILE_RULE_NAME } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setApprovalPolicies } from "./approval-write.js";
import type { Db } from "./db.js";
import type { JobFormQuestion } from "./job-form-schema.js";
import { saveJobForm } from "./job-form-write.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { candidate } from "./schema.js";
import { setProfileSetting } from "./settings-write.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// ADR-0050's built-in "Your profile only" rule against the Gate's other guards: each still keeps a
// package built only from Paul's details waiting. The fixture's package is in the queue band with
// no filled field, so the built-in rule would send it. Synthetic data only.

const NOW = new Date("2026-12-10T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, NOW);
});

afterEach(() => close());

describe("the built-in profile rule and the Gate's other guards (NS-407)", () => {
  it("sends the fixture's package when nothing else holds it", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const filed = await fx.file();
    expect(filed.ok ? filed.value.outcome : filed.error).toEqual({
      auto: true,
      rule: PROFILE_RULE_NAME,
    });
  });

  it("never sends an application once offered the by-hand exit (#794)", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const recorded = await recordPackageNeedsHuman(db, {
      candidateId,
      applicationId: fx.applicationId,
      reasons: { apply_by_hand: 1 },
      basis: "a".repeat(64),
    });
    if (!recorded.ok) throw new Error(recorded.error.kind);
    const filed = await fx.file({ packageId: randomUUID() });
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "offered_by_hand" },
      null,
    ]);
  });

  it("never sends a resume Claude reworded (NS-187)", async () => {
    const fx = await packageFixture(db, candidateId, {
      now: NOW,
      profileRule: true,
      reworded: true,
    });
    const filed = await fx.file();
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "reworded_resume" },
      null,
    ]);
  });

  it("stops at the daily limit Paul set on his own rule", async () => {
    const set = await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "strong fit",
          kind: "application_package",
          minFit: 0,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 100,
          maxPerDay: 1,
        },
      ],
    });
    if (!set.ok) throw new Error("policy set refused");
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const first = await fx.file();
    const second = await fx.file({ packageId: randomUUID() });
    expect(
      [first, second].map((r) =>
        r.ok ? [r.value.outcome, r.value.decision?.ruleName ?? null] : r.error,
      ),
    ).toEqual([
      [{ auto: true, rule: "strong fit" }, "strong fit"],
      [{ auto: false, why: [{ rule: "strong fit", failed: ["daily_limit"] }] }, null],
    ]);
  });
});

// NS-416: a factual answer the Gate itself reads from Paul's stored settings, for the stored form's
// own label, counts as his own details. One required choice question; Paul's setting answers it.
describe("factual settings count as Paul's own details (NS-416)", () => {
  const question = (label: string, choices: string[] | null): JobFormQuestion => ({
    fieldName: "question_9",
    label,
    required: true,
    kind: choices === null ? "text" : "select",
    choices: choices === null ? null : choices.map((c, i) => ({ label: c, value: String(i) })),
    group: 1,
  });
  const setUp = async (
    q: JobFormQuestion,
    setting: { field: string; qualifier?: string; value: string },
  ) => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    await saveJobForm(db, { candidateId, jobId: fx.jobId, ats: "greenhouse", questions: [q] });
    const saved = await setProfileSetting(db, { candidateId, ...setting });
    if (!saved.ok) throw new Error(saved.error.kind);
    return fx;
  };
  const outcome = async (fx: Awaited<ReturnType<typeof setUp>>, value: string) => {
    const filed = await fx.file({ fields: { question_9: value } });
    if (!filed.ok) throw new Error(filed.error.kind);
    return filed.value.decision?.ruleName ?? null;
  };

  it("sends a sponsorship answer that is exactly Paul's stored setting", async () => {
    const fx = await setUp(
      question("Will you now or in the future require visa sponsorship?", ["Yes", "No"]),
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "No")).toBe(PROFILE_RULE_NAME);
  });

  it("sends a work authorization answer for the country the label names", async () => {
    const fx = await setUp(
      question("Are you legally authorized to work in the United States?", ["Yes", "No"]),
      { field: "work_authorization", qualifier: "United States", value: "yes" },
    );
    expect(await outcome(fx, "Yes")).toBe(PROFILE_RULE_NAME);
  });

  it("sends the one choice that starts with Paul's Yes (NS-388)", async () => {
    const fx = await setUp(
      question("Are you legally authorized to work in the United States?", [
        "Yes, I am authorized",
        "No, I am not",
      ]),
      { field: "work_authorization", qualifier: "United States", value: "yes" },
    );
    expect(await outcome(fx, "Yes, I am authorized")).toBe(PROFILE_RULE_NAME);
  });

  it("waits for Paul when the value isn't the one his setting gives", async () => {
    const fx = await setUp(
      question("Will you now or in the future require visa sponsorship?", ["Yes", "No"]),
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "Yes")).toBeNull();
  });

  it("waits for Paul on a question about someone else, worded like his own", async () => {
    const fx = await setUp(
      question("Will your spouse now or in the future require visa sponsorship?", ["Yes", "No"]),
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "No")).toBeNull();
  });

  it("sends a text box holding exactly Paul's stored answer", async () => {
    const fx = await setUp(
      question("Will you now or in the future require visa sponsorship?", null),
      {
        field: "needs_sponsorship",
        value: "no",
      },
    );
    expect(await outcome(fx, "No")).toBe(PROFILE_RULE_NAME);
  });

  it("takes the choice equal to Paul's answer over one that only starts with it", async () => {
    const fx = await setUp(
      question("Are you legally authorized to work in the United States?", [
        "Yes, I am authorized",
        "Yes",
        "No",
      ]),
      { field: "work_authorization", qualifier: "United States", value: "yes" },
    );
    expect([await outcome(fx, "Yes, I am authorized"), await outcome(fx, "Yes")]).toEqual([
      null,
      PROFILE_RULE_NAME,
    ]);
  });

  it("waits for Paul on a label with a letter that can hide a not", async () => {
    // A Cyrillic "о" in "now".
    const fx = await setUp(
      question("Will you n\u043ew or in the future require visa sponsorship?", ["Yes", "No"]),
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "No")).toBeNull();
  });

  it("waits for Paul on a list of several picks", async () => {
    const fx = await setUp(
      {
        ...question("Will you now or in the future require visa sponsorship?", ["Yes", "No"]),
        kind: "multi_select",
      },
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "No")).toBeNull();
  });

  it("waits for Paul when the stored form names the field twice", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const q = question("Will you now or in the future require visa sponsorship?", ["Yes", "No"]);
    await saveJobForm(db, {
      candidateId,
      jobId: fx.jobId,
      ats: "greenhouse",
      questions: [q, { ...q, label: "Do you smoke?" }],
    });
    const saved = await setProfileSetting(db, {
      candidateId,
      field: "needs_sponsorship",
      value: "no",
    });
    if (!saved.ok) throw new Error(saved.error.kind);
    expect(await outcome(fx, "No")).toBeNull();
  });

  it("waits for Paul when two choices read alike", async () => {
    const fx = await setUp(
      question("Will you now or in the future require visa sponsorship?", ["Yes", "No", "no "]),
      { field: "needs_sponsorship", value: "no" },
    );
    expect(await outcome(fx, "No")).toBeNull();
  });

  it("waits for Paul when no setting answers the question", async () => {
    const fx = await setUp(
      question("Are you legally authorized to work in Canada?", ["Yes", "No"]),
      { field: "work_authorization", qualifier: "United States", value: "yes" },
    );
    expect(await outcome(fx, "Yes")).toBeNull();
  });
});
