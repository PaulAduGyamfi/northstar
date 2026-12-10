import { randomUUID } from "node:crypto";
import { CandidateId, type PolicyRule } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setApprovalPolicies } from "./approval-write.js";
import { applicationOfferedByHand, packagesOfferedByHand } from "./by-hand-offered-read.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { candidate, domainEvent } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// The Gate's guard against sending twice (#794): an application once offered "apply on the job
// site yourself" is never approved by a rule, since Paul may have applied there already. The
// package fixture builds a package the strong-fit rule approves. Synthetic data only.

const NOW = new Date("2026-11-25T12:00:00Z");
const rule: PolicyRule = {
  name: "strong fit",
  kind: "application_package",
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
};
const basis = (c: string) => c.repeat(64);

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

async function stop(applicationId: string, reasons: Record<string, number>, c = "a") {
  const recorded = await recordPackageNeedsHuman(db, {
    candidateId,
    applicationId,
    reasons,
    basis: basis(c),
  });
  if (!recorded.ok) throw new Error(recorded.error.kind);
}

describe("a rule never approves an application offered the by-hand exit (#794)", () => {
  it("keeps a round waiting for Paul once the application stopped on a question he can only answer on the site", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await stop(fx.applicationId, { not_a_choice: 1 });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect([filed.value.outcome, filed.value.decision]).toEqual([
      { auto: false, why: "offered_by_hand" },
      null,
    ]);
  });

  it("keeps it waiting after an earlier by-hand site stop, even once newer stops followed", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await stop(fx.applicationId, { apply_by_hand: 1 }, "a");
    await stop(fx.applicationId, { no_contact: 1 }, "b");
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.outcome).toEqual({ auto: false, why: "offered_by_hand" });
  });

  it("still lets the rule approve after a stop Northstar finishes itself", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await stop(fx.applicationId, { not_matched: 1, no_bank_answer: 1 });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.outcome).toEqual({ auto: true, rule: "strong fit" });
  });

  it("names a waiting package only once its application was offered the exit", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await stop(fx.applicationId, { not_matched: 1 }, "a");
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    const before = [
      await packagesOfferedByHand(db, candidateId, [filed.value.requestId]),
      await applicationOfferedByHand(db, candidateId, fx.applicationId),
    ];
    await stop(fx.applicationId, { no_choice_answer: 1 }, "b");
    const after = [
      await packagesOfferedByHand(db, candidateId, [filed.value.requestId]),
      await applicationOfferedByHand(db, candidateId, fx.applicationId),
    ];
    expect([before, after]).toEqual([
      [[], false],
      [[filed.value.requestId], true],
    ]);
  });

  it("never counts another candidate's stop on the same application name", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const [c2] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!c2) throw new Error("no candidate");
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId: c2.id,
      aggregate: `application:${fx.applicationId}`,
      type: "package.needs_human",
      actor: "system",
      reason: "test",
      inputsSummary: "",
      payload: { applicationId: fx.applicationId, reasons: { apply_by_hand: 1 }, items: 1 },
      links: [],
      idempotencyKey: "test:other-candidate",
      occurredAt: NOW,
    });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.outcome).toEqual({ auto: true, rule: "strong fit" });
  });
});
