import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  type PolicyRule,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decideApprovals,
  requestApproval,
  setApprovalPolicies,
  undoDecision,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { canPrepareAgain, requeueTurnedDown } from "./requeue-write.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// "Prepare it again" (NS-293) against the Gate's policies, on PGlite: a round Paul turned down
// stays turned down across rounds. The package fixture builds a package the strong-fit rule
// approves, so a policy would approve every round if the Gate let it. Synthetic data only.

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
});

afterEach(() => close());

describe("requeueTurnedDown and the Gate's policies (NS-293)", () => {
  it("never lets a policy approve the round after Paul turned one down and asked to prepare it again", async () => {
    await setApprovalPolicies(db, { candidateId, rules: [rule] });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    // The policy approves the first round as it is filed; Paul undoes that and turns it down.
    const first = await fx.file({ packageId: randomUUID() });
    if (!first.ok || !first.value.decision) throw new Error("the first round wasn't auto-approved");
    await undoDecision(db, { candidateId, decisionId: first.value.decision.decisionId });
    const rejected = await decideApprovals(db, {
      candidateId,
      requestIds: [first.value.requestId],
      decision: "reject",
      reason: "Not this one",
    });
    if (!rejected.ok) throw new Error(rejected.error.kind);
    await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS + 60_000));

    const requeued = await requeueTurnedDown(db, candidateId, fx.applicationId);
    // The next round: a new package id, so a new subject, with the same strong-fit facts.
    const next = await fx.file({ packageId: randomUUID() });
    if (!next.ok) throw new Error(next.error.kind);
    expect([
      requeued,
      next.value.requestId !== first.value.requestId,
      next.value.outcome,
      next.value.decision,
    ]).toEqual([
      { ok: true, value: { replayed: false } },
      true,
      { auto: false, why: "declined_before" },
      null,
    ]);
  });

  it("offers it again only once Paul's rejection can no longer be undone", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const first = await fx.file({ packageId: randomUUID() });
    if (!first.ok) throw new Error(first.error.kind);
    await decideApprovals(db, {
      candidateId,
      requestIds: [first.value.requestId],
      decision: "reject",
      reason: "Not this one",
    });
    const undoable = await canPrepareAgain(db, candidateId, fx.applicationId);
    await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS + 60_000));
    const settled = await canPrepareAgain(db, candidateId, fx.applicationId);
    expect([undoable, settled]).toEqual([false, true]);
  });

  it("reads a newer general filler package as the newest round, never the turned-down one behind it (NS-316)", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const first = await fx.file({ packageId: randomUUID() });
    if (!first.ok) throw new Error(first.error.kind);
    await decideApprovals(db, {
      candidateId,
      requestIds: [first.value.requestId],
      decision: "reject",
      reason: "Not this one",
    });
    await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS + 60_000));
    // A general filler round filed after it, still waiting for Paul.
    await fileGeneric(fx.applicationId);
    expect([
      await canPrepareAgain(db, candidateId, fx.applicationId),
      await requeueTurnedDown(db, candidateId, fx.applicationId),
    ]).toEqual([false, { ok: false, error: { kind: "NotTurnedDown" } }]);
  });
});

// A generic request and its stored row, as requestGenericPackageApproval leaves them, stored after
// every other package.
async function fileGeneric(applicationId: string): Promise<void> {
  const sha = "b".repeat(64);
  const filed = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: sha,
    facts: null,
    actor: "system",
    idempotencyKey: randomUUID(),
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  await db.insert(genericApplicationPackage).values({
    candidateId,
    requestId: filed.value.requestId,
    applicationId,
    contentSha256: sha,
    package: { ats: "generic" } as unknown as GenericApplicationPackage,
    createdAt: new Date(Date.now() + 3_600_000),
  });
}
