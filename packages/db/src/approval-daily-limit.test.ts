import { randomUUID } from "node:crypto";
import { CandidateId, type PolicyRule } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { policyApprovalsToday, setApprovalPolicies, undoDecision } from "./approval-write.js";
import type { Db } from "./db.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// An auto-approve rule's daily limit at the Gate (NS-326): the Gate counts today's live policy
// approvals by its own clock and hands the count to the evaluator. Synthetic data only.

const NOW = new Date("2026-11-25T12:00:00Z");
const rule: PolicyRule = {
  name: "Strong matches",
  kind: "application_package",
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
  maxPerDay: 2,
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
});

afterEach(async () => {
  await close();
});

describe("a rule's daily limit at the Gate (NS-326)", () => {
  it("approves by policy up to the day's limit, then makes the next package wait", async () => {
    await setApprovalPolicies(db, { candidateId, rules: [rule] });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const outcomes = [];
    for (let i = 0; i < 3; i++) {
      const filed = await fx.file({ packageId: randomUUID() });
      if (!filed.ok) throw new Error(filed.error.kind);
      outcomes.push(filed.value.outcome);
    }
    expect(outcomes).toEqual([
      { auto: true, rule: "Strong matches" },
      { auto: true, rule: "Strong matches" },
      { auto: false, why: [{ rule: "Strong matches", failed: ["daily_limit"] }] },
    ]);
  });

  it("doesn't count yesterday's approvals toward today's limit", async () => {
    await setApprovalPolicies(db, { candidateId, rules: [rule] });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    // Yesterday: two policy approvals, the whole limit.
    await setGateClock(db, new Date(NOW.getTime() - 24 * 3_600_000));
    await fx.file({ packageId: randomUUID() });
    await fx.file({ packageId: randomUUID() });
    await setGateClock(db, NOW);
    const next = await fx.file({ packageId: randomUUID() });
    expect(next.ok && next.value.outcome).toEqual({ auto: true, rule: "Strong matches" });
  });

  it("doesn't count an approval Paul undid", async () => {
    await setApprovalPolicies(db, { candidateId, rules: [rule] });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await fx.file({ packageId: randomUUID() });
    const undone = await fx.file({ packageId: randomUUID() });
    const decisionId = undone.ok ? (undone.value.decision?.decisionId ?? "") : "";
    const undo = await undoDecision(db, { candidateId, decisionId });
    // Two approved today, one undone: one counts.
    const count = await db.transaction((tx) => policyApprovalsToday(tx, candidateId));
    expect([undo.ok, count]).toEqual([true, 1]);
  });

  it("never counts for a rule with no daily limit", async () => {
    const { maxPerDay: _limit, ...unlimited } = rule;
    await setApprovalPolicies(db, { candidateId, rules: [unlimited] });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const outcomes: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      const filed = await fx.file({ packageId: randomUUID() });
      outcomes.push(filed.ok ? filed.value.outcome : filed.error.kind);
    }
    const approved = { auto: true, rule: "Strong matches" };
    expect(outcomes).toEqual([approved, approved, approved]);
  });
});
