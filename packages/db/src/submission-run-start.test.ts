import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decideApprovals,
  requestApproval,
  setApprovalPolicies,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { recordDeadLetter } from "./dead-letter-write.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { candidate } from "./schema.js";
import { readMissedRounds, recordRoundStart } from "./submission-run-start-write.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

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

  it("leaves out an older approved round behind a newer one of the same application", async () => {
    const older = await fileRound();
    await approve(older.requestId);
    await at(0.1);
    await fileRound();
    await at(2);
    expect(await readMissedRounds(db, candidateId)).toEqual([]);
  });

  it("names a general filler round approved past the hour too (NS-316 slice 8c)", async () => {
    const sha = "d".repeat(64);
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
      applicationId: fx.applicationId,
      contentSha256: sha,
      package: { ats: "generic" } as never,
    });
    await approve(filed.value.requestId);
    await at(2);
    expect(await readMissedRounds(db, candidateId)).toEqual([
      { applicationId: fx.applicationId, packageSha256: sha },
    ]);
  });

  it("drops a missed round once its application moves on from awaiting_approval", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(2);
    const before = await readMissedRounds(db, candidateId);
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(fx.applicationId),
      from: "awaiting_approval",
      to: "withdrawn",
      actor: "user",
      reason: "test",
      inputsSummary: "test",
      links: [],
      idempotencyKey: `test:${randomUUID()}`,
    });
    expect([before.length, moved.ok, await readMissedRounds(db, candidateId)]).toEqual([
      1,
      true,
      [],
    ]);
  });

  it("leaves out a round already lettered, so unresolved letters never fill the limit", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(2);
    const before = await readMissedRounds(db, candidateId);
    await recordDeadLetter(db, {
      candidateId,
      kind: "pipeline.round",
      subject: `application:${fx.applicationId}`,
      reasonCode: "round_never_started",
      attempts: 1,
      idempotencyKey: `pipeline.round:${fx.applicationId}:${round.sha}`,
    });
    expect([before.length, await readMissedRounds(db, candidateId)]).toEqual([1, []]);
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
