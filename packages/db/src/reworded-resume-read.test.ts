import { randomUUID } from "node:crypto";
import { CandidateId, type PolicyRule } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setApprovalPolicies } from "./approval-write.js";
import type { Db } from "./db.js";
import { readPackageInputs } from "./package-read.js";
import { resumeIsReworded, rewordedPackageRequests } from "./reworded-resume-read.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// The Gate's guard on reworded resumes (#794): a package whose resume PDF comes from a version
// Claude reworded (NS-187) is never approved by a rule, even one saved after the rewording. The
// package fixture builds a package the strong-fit rule approves. Synthetic data only.

const NOW = new Date("2026-11-25T12:00:00Z");
const rule: PolicyRule = {
  name: "strong fit",
  kind: "application_package",
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, NOW);
  await setApprovalPolicies(db, { candidateId, rules: [rule] });
});

afterEach(() => close());

describe("a rule never approves a package that sends a reworded resume (#794)", () => {
  it("keeps a round waiting for Paul when its resume is a reworded version", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, reworded: true });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect([filed.value.outcome, filed.value.decision]).toEqual([
      { auto: false, why: "reworded_resume" },
      null,
    ]);
  });

  it("still lets the rule approve a round whose resume is the plain tailored version", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.outcome).toEqual({ auto: true, rule: "strong fit" });
  });

  it("reads rewording only from the application's own job and the PDF it names", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, reworded: true });
    const pdf = (await readPackageInputs(db, candidateId, fx.applicationId))?.resume?.pdfSha256;
    if (pdf === undefined || pdf === null) throw new Error("no stored PDF");
    const [c2] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!c2) throw new Error("no candidate");
    expect([
      await resumeIsReworded(db, candidateId, fx.applicationId, pdf),
      await resumeIsReworded(db, candidateId, fx.applicationId, "d".repeat(64)),
      await resumeIsReworded(db, CandidateId.parse(c2.id), fx.applicationId, pdf),
      await resumeIsReworded(db, candidateId, randomUUID(), pdf),
    ]).toEqual([true, false, false, false]);
  });
});

describe("rewordedPackageRequests (NS-422)", () => {
  it("names a waiting package that sends a reworded resume, and no other", async () => {
    const reworded = await packageFixture(db, candidateId, { now: NOW, reworded: true });
    const a = await reworded.file({ packageId: randomUUID() });
    if (!a.ok) throw new Error(a.error.kind);
    expect(
      await rewordedPackageRequests(db, candidateId, [a.value.requestId, randomUUID(), "bad"]),
    ).toEqual([a.value.requestId]);
  });

  it("names nothing for a package whose resume is the plain tailored version", async () => {
    const plain = await packageFixture(db, candidateId, { now: NOW });
    const p = await plain.file({ packageId: randomUUID() });
    if (!p.ok) throw new Error(p.error.kind);
    expect(await rewordedPackageRequests(db, candidateId, [p.value.requestId])).toEqual([]);
  });

  it("names nothing for another candidate's request", async () => {
    const reworded = await packageFixture(db, candidateId, { now: NOW, reworded: true });
    const r = await reworded.file({ packageId: randomUUID() });
    if (!r.ok) throw new Error(r.error.kind);
    const [c2] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!c2) throw new Error("no candidate");
    expect(
      await rewordedPackageRequests(db, CandidateId.parse(c2.id), [r.value.requestId]),
    ).toEqual([]);
  });
});
