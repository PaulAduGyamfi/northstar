import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decideApprovals,
  setApprovalPolicies,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { application, candidate } from "./schema.js";
import { readMissedRounds, recordRoundStart } from "./submission-run-start-write.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// Approved rounds the starter never reached (NS-286) on PGlite: a round is lettered only once it
// is approved, past the open hour, still waiting at awaiting_approval and has no recorded start.
// Synthetic data only.

const T0 = new Date("2026-11-25T12:00:00Z");
const HOUR = 3_600_000;
const SHA = /^[0-9a-f]{64}$/;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let fx: PackageFixture;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, T0);
  // No rules: every package waits for Paul.
  await setApprovalPolicies(db, { candidateId, rules: [] });
  fx = await packageFixture(db, candidateId, { now: T0 });
});

afterEach(() => close());

// Files a round at T0 and gives its request id and stored hash.
async function fileRound(): Promise<{ requestId: string; sha: string }> {
  const packageId = randomUUID();
  const filed = await fx.file({ packageId });
  if (!filed.ok) throw new Error(filed.error.kind);
  return { requestId: filed.value.requestId, sha: fx.hashOf(packageId) };
}

async function approve(requestId: string): Promise<string> {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  if (!decided.ok) throw new Error(decided.error.kind);
  const result = decided.value[0]?.result;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

// The Gate's clock `hours` after T0.
const at = (hours: number) => setGateClock(db, new Date(T0.getTime() + hours * HOUR));

describe("readMissedRounds (NS-286)", () => {
  it("names an approved round past the hour with no recorded start, once a pass reads it", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(2);
    const missed = await readMissedRounds(db, candidateId);
    expect([missed, SHA.test(round.sha)]).toEqual([
      [{ applicationId: fx.applicationId, packageSha256: round.sha }],
      true,
    ]);
  });

  it("leaves out a round whose start was recorded, and records it only once", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    const named = { applicationId: fx.applicationId, packageSha256: round.sha };
    await recordRoundStart(db, candidateId, named);
    await recordRoundStart(db, candidateId, named);
    await at(2);
    expect(await readMissedRounds(db, candidateId)).toEqual([]);
  });

  it("leaves out a round still inside the hour, and a pending one", async () => {
    const round = await fileRound();
    await at(0.5);
    const pending = await readMissedRounds(db, candidateId);
    await approve(round.requestId);
    expect([pending, await readMissedRounds(db, candidateId)]).toEqual([[], []]);
  });

  it("leaves out a rejected, an undone and a withdrawn round", async () => {
    const rejected = await fileRound();
    await decideApprovals(db, {
      candidateId,
      requestIds: [rejected.requestId],
      decision: "reject",
      reason: "not for me",
    });
    await at(2);
    const afterReject = await readMissedRounds(db, candidateId);
    await at(3);
    const undone = await fileRound();
    const decisionId = await approve(undone.requestId);
    await undoDecision(db, { candidateId, decisionId });
    await at(5);
    const afterUndo = await readMissedRounds(db, candidateId);
    const withdrawn = await fileRound();
    await approve(withdrawn.requestId);
    await withdrawApproval(db, { candidateId, requestId: withdrawn.requestId, by: "user" });
    await at(7);
    expect([afterReject, afterUndo, await readMissedRounds(db, candidateId)]).toEqual([[], [], []]);
  });

  it("leaves out an older round of the application, and one whose application moved on", async () => {
    const older = await fileRound();
    await approve(older.requestId);
    await at(0.1);
    await fileRound();
    await at(2);
    const behindNewer = await readMissedRounds(db, candidateId);
    await db
      .update(application)
      .set({ status: "submitted" })
      .where(eq(application.id, fx.applicationId));
    expect([behindNewer, await readMissedRounds(db, candidateId)]).toEqual([[], []]);
  });

  it("leaves out a round approved more than a week ago", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(24 * 8);
    expect(await readMissedRounds(db, candidateId)).toEqual([]);
  });
});

describe("recordRoundStart (NS-286)", () => {
  it("refuses another candidate's application", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    await expect(
      recordRoundStart(db, CandidateId.parse(other?.id), {
        applicationId: fx.applicationId,
        packageSha256: "a".repeat(64),
      }),
    ).rejects.toThrow();
  });
});
