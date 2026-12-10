import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decideApprovals,
  setApprovalPolicies,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { type DeadLetterAction, recordDeadLetter, resolveDeadLetter } from "./dead-letter-write.js";
import { deadLetterResolution } from "./resilience-schema.js";
import { candidate } from "./schema.js";
import { readRedriveRounds, recordRedrive } from "./submission-redrive.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// Paul's "Try again" on a submission letter (NS-385) on PGlite: only a retried letter of a run
// that ended without sending, whose round still waits with a live approval, is read, and once.
// Synthetic data only.

const T0 = new Date("2026-11-25T12:00:00Z");
const HOUR = 3_600_000;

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
  await setApprovalPolicies(db, { candidateId, rules: [] });
  fx = await packageFixture(db, candidateId, { now: T0 });
});

afterEach(() => close());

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
  const result = decided.ok ? decided.value[0]?.result : undefined;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

// A run's ending letter on the application, resolved by Paul.
async function letter(reasonCode: string, action: DeadLetterAction | null): Promise<string> {
  const recorded = await recordDeadLetter(db, {
    candidateId,
    kind: "apply.submission",
    subject: `application:${fx.applicationId}`,
    reasonCode,
    attempts: 1,
    idempotencyKey: `application:${fx.applicationId}:submit:${randomUUID()}`,
  });
  if (!recorded.ok) throw new Error(recorded.error.kind);
  const id = recorded.value.deadLetterId;
  if (action !== null) {
    await resolveDeadLetter(db, { candidateId, deadLetterId: id, action, actor: "user" });
  }
  return id;
}

// Presses in these tests come after this; the product's own cutoff is a fixed day.
const FROM = new Date("2020-01-01T00:00:00Z");
const read = () => readRedriveRounds(db, candidateId, FROM);

const at = (hours: number) => setGateClock(db, new Date(T0.getTime() + hours * HOUR));

describe("readRedriveRounds (NS-385)", () => {
  it("gives a retried letter's round with its live approval", async () => {
    const round = await fileRound();
    const decisionId = await approve(round.requestId);
    await at(1);
    const deadLetterId = await letter("gave_up_held_back", "retry");
    expect(await read()).toEqual([
      { deadLetterId, applicationId: fx.applicationId, packageSha256: round.sha, decisionId },
    ]);
  });

  it("reads each redrivable ending: gave up, every attempt failed, sending off or no browser ready", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    const seen: string[] = [];
    for (const reason of [
      "gave_up_ats_busy",
      "activity_failed",
      "not_started_sending_off",
      "not_started_no_browser",
    ]) {
      await letter(reason, "retry");
      const [next] = await read();
      if (!next) throw new Error(`no round for ${reason}`);
      seen.push(next.deadLetterId);
      await recordRedrive(db, { candidateId, round: next });
    }
    expect(seen).toHaveLength(4);
  });

  it("never acts on an older letter's Try again once a newer letter came: Paul may apply himself", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    await letter("gave_up_held_back", "retry");
    await letter("gave_up_held_back", "hand_off");
    expect(await read()).toEqual([]);
  });

  it("leaves out a Try again pressed before the cutoff, when it restarted nothing", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    await letter("gave_up_held_back", "retry");
    expect(await readRedriveRounds(db, candidateId, new Date(Date.now() + HOUR))).toEqual([]);
  });

  it("leaves out a Try again older than a day, or one not pressed by Paul", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    const old = await letter("gave_up_held_back", null);
    await db.insert(deadLetterResolution).values({
      candidateId,
      deadLetterId: old,
      action: "retry",
      actor: "user",
      resolvedAt: new Date(Date.now() - 25 * HOUR),
    });
    const stale = await read();
    const bySystem = await letter("gave_up_held_back", null);
    await resolveDeadLetter(db, {
      candidateId,
      deadLetterId: bySystem,
      action: "retry",
      actor: "system",
    });
    expect([stale, await read()]).toEqual([[], []]);
  });

  it("leaves out a letter Paul didn't retry, a refused ending and a Gate ending", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    await letter("gave_up_held_back", null);
    await letter("gave_up_held_back", "skip");
    await letter("gave_up_held_back", "hand_off");
    await letter("refused_posting_closed", "retry");
    await letter("not_approved_withdrawn", "retry");
    expect(await read()).toEqual([]);
  });

  it("reads a letter once its restart is recorded never again, and records it once", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await at(1);
    await letter("gave_up_held_back", "retry");
    const [first] = await read();
    if (!first) throw new Error("no round");
    expect([
      await recordRedrive(db, { candidateId, round: first }),
      await recordRedrive(db, { candidateId, round: first }),
      await read(),
    ]).toEqual(["recorded", "exists", []]);
  });

  it("leaves out a round whose approval is still in its undo window, or withdrawn", async () => {
    const round = await fileRound();
    await approve(round.requestId);
    await letter("gave_up_held_back", "retry");
    const inWindow = await read();
    await at(1);
    await withdrawApproval(db, { candidateId, requestId: round.requestId, by: "user" });
    expect([inWindow, await read()]).toEqual([[], []]);
  });

  it("leaves out a round whose approval Paul undid", async () => {
    const round = await fileRound();
    const decisionId = await approve(round.requestId);
    await undoDecision(db, { candidateId, decisionId });
    await at(1);
    await letter("gave_up_held_back", "retry");
    expect(await read()).toEqual([]);
  });

  it("never sends a later round for a letter written before its approval: Paul may apply himself", async () => {
    const first = await fileRound();
    await approve(first.requestId);
    await at(1);
    await letter("gave_up_held_back", "retry");
    // A later round of the same application, approved after the letter was written. Letters are
    // stamped by the real clock, so the Gate's clock moves past it here, as in production.
    const after = Date.now() + HOUR;
    await setGateClock(db, new Date(after));
    const later = await fileRound();
    await approve(later.requestId);
    await setGateClock(db, new Date(after + HOUR));
    expect(await read()).toEqual([]);
  });
});
