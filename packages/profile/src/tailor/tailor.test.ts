import { describe, expect, it } from "vitest";
import { tailorResume } from "./tailor.js";
import { evidenceAtom, redisMaster, sampleJob, sampleMaster } from "./test/master.js";

const ids = (r: ReturnType<typeof tailorResume>) =>
  r.sections.map((s) => [s.roleId, s.lines.map((l) => l.atomIds.join("+"))]);

describe("tailorResume", () => {
  it("leaves a skill no atom proves out of the resume and notes it as not claimed", () => {
    const resume = tailorResume(sampleMaster(), sampleJob());
    const text = JSON.stringify([resume.summary, resume.sections, resume.skills]);
    expect(text.includes("Kubernetes")).toBe(false);
    expect(resume.notClaimed).toEqual(["not claimed: Kubernetes (no evidence)"]);
  });

  it("puts atoms the job asks for first inside a role and keeps roles in resume order", () => {
    const resume = tailorResume(sampleMaster(), sampleJob());
    expect(ids(resume)).toEqual([
      // atom-1 (Postgres) and atom-3 (Terraform) each meet one must-have; resume order breaks
      // the tie. atom-2 meets nothing.
      ["role-1", ["atom-1", "atom-3", "atom-2"]],
      ["role-2", ["atom-4"]],
      [null, ["atom-5"]],
    ]);
  });

  it("uses each atom's own resume line verbatim without its bullet marker", () => {
    const resume = tailorResume(sampleMaster(), sampleJob());
    expect(resume.sections[1]?.lines).toEqual([
      {
        text: "Built a route planner in Python that cut planning time by 35%.",
        atomIds: ["atom-4"],
      },
    ]);
  });

  it("drops the least relevant atoms past the line budget and keeps every role", () => {
    const resume = tailorResume(sampleMaster(), sampleJob(), { maxLines: 3 });
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-1", "atom-3"]],
      ["role-2", ["atom-4"]],
      [null, []],
    ]);
  });

  it("keeps a line Paul always keeps over a more relevant one past the budget (NS-413)", () => {
    const resume = tailorResume(sampleMaster(), sampleJob(), {
      maxLines: 3,
      keep: new Set(["atom-5"]),
    });
    // Each role's best line outlasts every second line (NS-424), so role-2 keeps atom-4 and
    // role-1 gives up atom-3; the kept project line still stays.
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-1"]],
      ["role-2", ["atom-4"]],
      [null, ["atom-5"]],
    ]);
  });

  it("never shows a line Paul left out, even with room for it (NS-413)", () => {
    const resume = tailorResume(sampleMaster(), sampleJob(), { leaveOut: new Set(["atom-1"]) });
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-3", "atom-2"]],
      ["role-2", ["atom-4"]],
      [null, ["atom-5"]],
    ]);
  });

  it("gives a left-out line's place in the budget to the next one (NS-413)", () => {
    const resume = tailorResume(sampleMaster(), sampleJob(), {
      maxLines: 3,
      leaveOut: new Set(["atom-1"]),
    });
    // atom-2 and atom-5 tie at no relevance: the one further down the resume goes.
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-3", "atom-2"]],
      ["role-2", ["atom-4"]],
      [null, []],
    ]);
  });

  it("drops the atom further down the resume first when relevance ties", () => {
    const resume = tailorResume(
      sampleMaster(),
      { title: null, requirements: [], niceToHaves: [] },
      {
        maxLines: 2,
      },
    );
    // atom-3 and atom-5 go first, the further down on the tie; then role-1's second line before
    // either role's first (NS-424).
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-1"]],
      ["role-2", ["atom-4"]],
      [null, []],
    ]);
  });

  it("keeps the current role's best line when only one line fits, even for an older role's match", () => {
    const resume = tailorResume(
      sampleMaster(),
      { title: null, requirements: ["Python"], niceToHaves: [] },
      { maxLines: 1 },
    );
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-1"]],
      ["role-2", []],
      [null, []],
    ]);
  });

  it("drops lines past each role's top two before any role's second line", () => {
    const resume = tailorResume(
      sampleMaster(),
      { title: null, requirements: [], niceToHaves: [] },
      { maxLines: 3 },
    );
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-1", "atom-2"]],
      ["role-2", ["atom-4"]],
      [null, []],
    ]);
  });

  it("adds a skill the job asks for when an atom proves it, citing that atom", () => {
    const resume = tailorResume(sampleMaster(), sampleJob());
    expect(resume.skills).toEqual([
      // The job's order first (Terraform, then Postgres, then Python), then the rest.
      { name: "Terraform", atomIds: ["atom-3"], added: true },
      { name: "Postgres", atomIds: [], added: false },
      { name: "Python", atomIds: [], added: false },
      { name: "Go", atomIds: [], added: false },
      { name: "Kafka", atomIds: [], added: false },
    ]);
  });

  it("adds a skill the job asks for when only a LinkedIn or site atom names it, citing that atom", () => {
    const master = { ...sampleMaster(), skillEvidence: [evidenceAtom("ev-1", ["Kubernetes"])] };
    const resume = tailorResume(master, sampleJob());
    expect([resume.skills.find((s) => s.name === "Kubernetes"), resume.notClaimed]).toEqual([
      { name: "Kubernetes", atomIds: ["ev-1"], added: true },
      [],
    ]);
  });

  it("leaves out a LinkedIn or site skill the job doesn't ask for", () => {
    const master = { ...sampleMaster(), skillEvidence: [evidenceAtom("ev-1", ["Rust"])] };
    expect(tailorResume(master, sampleJob()).skills.map((s) => s.name)).toEqual([
      "Terraform",
      "Postgres",
      "Python",
      "Go",
      "Kafka",
    ]);
  });

  it("cites the resume atom, not the LinkedIn or site atom, for a skill both name", () => {
    const master = { ...sampleMaster(), skillEvidence: [evidenceAtom("ev-1", ["Terraform"])] };
    expect(tailorResume(master, sampleJob()).skills[0]).toEqual({
      name: "Terraform",
      atomIds: ["atom-3"],
      added: true,
    });
  });

  it("never puts a LinkedIn or site atom on an experience line", () => {
    const master = { ...sampleMaster(), skillEvidence: [evidenceAtom("ev-1", ["Kubernetes"])] };
    const resume = tailorResume(master, sampleJob());
    const lineIds = resume.sections.flatMap((s) => s.lines.flatMap((l) => l.atomIds));
    expect(lineIds.includes("ev-1")).toBe(false);
  });

  it("ranks a line for a requirement its own text names when its tools list doesn't", () => {
    const job = { title: null, requirements: ["Redis"], niceToHaves: [] };
    expect(ids(tailorResume(redisMaster(), job))[0]).toEqual([
      "role-1",
      ["atom-2", "atom-1", "atom-3"],
    ]);
  });

  it("keeps a line its own text makes relevant when the page is trimmed", () => {
    const job = { title: null, requirements: ["Redis"], niceToHaves: [] };
    // Two lines: each role keeps its best one, so role-1's must be the Redis line.
    const resume = tailorResume(redisMaster(), job, { maxLines: 2 });
    expect(ids(resume)).toEqual([
      ["role-1", ["atom-2"]],
      ["role-2", ["atom-4"]],
      [null, []],
    ]);
  });

  it("doesn't rank a line for a job word its text uses only as an ordinary lower-case word", () => {
    // "Swift" is a job word only (not a skill, not in any `how`); "swift" in the line is English.
    const master = sampleMaster();
    const atoms = master.atoms.map((a) =>
      a.id === "atom-3" ? { ...a, sourceQuote: "• Wrote a swift on-call runbook." } : a,
    );
    const job = { title: null, requirements: ["Experience with Swift"], niceToHaves: [] };
    expect(ids(tailorResume({ ...master, atoms }, job))[0]).toEqual([
      "role-1",
      ["atom-1", "atom-2", "atom-3"],
    ]);
  });

  it("doesn't rank a line for a job word that only opens its sentence", () => {
    // "Swift" opens the line as an ordinary capitalised word, not the language.
    const master = sampleMaster();
    const atoms = master.atoms.map((a) =>
      a.id === "atom-3" ? { ...a, sourceQuote: "• Swift turnaround on the on-call runbook." } : a,
    );
    const job = { title: null, requirements: ["Experience with Swift"], niceToHaves: [] };
    expect(ids(tailorResume({ ...master, atoms }, job))[0]).toEqual([
      "role-1",
      ["atom-1", "atom-2", "atom-3"],
    ]);
  });

  it("ranks a line that opens with a job word written like a name", () => {
    const master = sampleMaster();
    const atoms = master.atoms.map((a) =>
      a.id === "atom-3" ? { ...a, sourceQuote: "• GraphQL gateway for the on-call runbook." } : a,
    );
    const job = { title: null, requirements: ["Experience with GraphQL"], niceToHaves: [] };
    expect(ids(tailorResume({ ...master, atoms }, job))[0]).toEqual([
      "role-1",
      ["atom-3", "atom-1", "atom-2"],
    ]);
  });

  it("adds no skill for a term only a line's text names", () => {
    const job = { title: null, requirements: ["Redis"], niceToHaves: [] };
    expect(tailorResume(redisMaster(), job).skills.some((s) => s.name === "Redis")).toBe(false);
  });

  it("still notes a requirement no line's text names as not claimed", () => {
    const job = { title: null, requirements: ["Redis", "Cassandra"], niceToHaves: [] };
    expect(tailorResume(redisMaster(), job).notClaimed).toEqual([
      "not claimed: Cassandra (no evidence)",
    ]);
  });

  it("writes no summary line", () => {
    expect(tailorResume(sampleMaster(), sampleJob()).summary).toEqual([]);
  });

  it("tailors the same inputs to the same resume", () => {
    expect(tailorResume(sampleMaster(), sampleJob())).toEqual(
      tailorResume(sampleMaster(), sampleJob()),
    );
  });

  it("counts a skill the master's skills list names as claimed, even with no atom behind it", () => {
    const master = { ...sampleMaster(), skills: [...sampleMaster().skills, "Rust"] };
    const job = { title: null, requirements: ["Rust", "Kubernetes"], niceToHaves: [] };
    expect(tailorResume(master, job).notClaimed).toEqual(["not claimed: Kubernetes (no evidence)"]);
  });

  it("gives a master with no atoms its role headers and skills and claims nothing", () => {
    const bare = { ...sampleMaster(), atoms: [] };
    const resume = tailorResume(bare, { ...sampleJob(), requirements: ["Terraform"] });
    expect([resume.sections, resume.notClaimed]).toEqual([
      [
        { roleId: "role-1", lines: [] },
        { roleId: "role-2", lines: [] },
      ],
      ["not claimed: Terraform (no evidence)"],
    ]);
  });
});
