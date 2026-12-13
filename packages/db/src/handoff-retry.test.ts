import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId, feedLine, UNDO_WINDOW_MS } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { claimSubmission, recordNeedsHuman, recordSubmitPressed } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { applicationSentBackByPaul, handoffRetryKey, retryHandoff } from "./handoff-retry-write.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { resolveHandoff } from "./handoff-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { readPipelineWork } from "./pipeline-state-read.js";
import { application, domainEvent } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// Paul's "Prepare it again" on a form's stop (NS-420, migration 0160) on PGlite. Synthetic ids
// and an example.com apply URL only.

const NOW = new Date("2026-12-10T12:00:00Z");
const APPLY_URL = "https://boards.example.com/acme/jobs/1";
const POSTING = "job-1:boards.example.com/acme/jobs/1";
const SHA = "e".repeat(64);
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let round = 0;
let lastDecision = "";

beforeEach(async () => {
  round = 0;
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(() => close());

// An approval past its undo window, each round 10 minutes after the last (past the claims' gap).
async function approvedDecision(): Promise<string> {
  const start = new Date(NOW.getTime() + round * 10 * 60_000);
  round += 1;
  await setGateClock(db, start);
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: SHA,
    facts: null,
    actor: "agent:apply",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, new Date(start.getTime() + UNDO_WINDOW_MS));
  lastDecision = outcome.value.decisionId;
  return outcome.value.decisionId;
}

const claimFor = async (appId: string) =>
  claimSubmission(db, {
    candidateId,
    applicationId: appId,
    decisionId: await approvedDecision(),
    ats: "greenhouse",
    postingId: POSTING,
  });

// A run of `appId` that stopped on the form: a challenge before any press, or no confirmation
// after one. Returns the handoff's id.
async function stoppedOnForm(pressed: boolean, appId = applicationId): Promise<string> {
  const claimed = await claimFor(appId);
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  const claimId = claimed.value.submission.submissionId;
  if (pressed) {
    const press = await recordSubmitPressed(db, candidateId, claimId);
    if (!press.ok) throw new Error(press.error.kind);
  }
  const stopped = await recordNeedsHuman(
    db,
    candidateId,
    claimId,
    pressed ? "no_confirmation" : "captcha",
    APPLY_URL,
  );
  if (!stopped.ok) throw new Error(stopped.error.kind);
  const [h] = await db
    .select({ id: applyHandoff.id })
    .from(applyHandoff)
    .where(eq(applyHandoff.submissionId, claimId));
  if (!h) throw new Error("no handoff");
  return h.id;
}

const retry = (handoffId: string, notSent = false) =>
  retryHandoff(db, { candidateId, handoffId, notSent });
const statusNow = async () =>
  (
    await db
      .select({ s: application.status })
      .from(application)
      .where(eq(application.id, applicationId))
  )[0]?.s;
const outcomeOf = async (handoffId: string) =>
  (
    await db
      .select({ outcome: applyHandoffDone.outcome })
      .from(applyHandoffDone)
      .where(eq(applyHandoffDone.handoffId, handoffId))
  )[0]?.outcome;
const rawRetry = (handoffId: string, outcome: "retry" | "retry_not_sent") =>
  sqlState(db.insert(applyHandoffDone).values({ candidateId, handoffId, outcome, doneAt: NOW }));

describe("retryHandoff", () => {
  it("closes an unpressed form stop as retry and sends the application back to be prepared, by Paul", async () => {
    const handoffId = await stoppedOnForm(false);
    const result = await retry(handoffId);
    const [move] = await db
      .select({ actor: domainEvent.actor, payload: domainEvent.payload })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          eq(domainEvent.idempotencyKey, handoffRetryKey(applicationId, handoffId)),
        ),
      );
    expect([
      result,
      await outcomeOf(handoffId),
      await statusNow(),
      move?.actor,
      (move?.payload as { reasonCode?: string } | undefined)?.reasonCode,
    ]).toEqual([
      { ok: true, value: { applicationId, replayed: false } },
      "retry",
      "queued",
      "user",
      "handoff_retry",
    ]);
  });

  it("is safe to repeat: a second press replays the move and writes nothing new", async () => {
    const handoffId = await stoppedOnForm(false);
    await retry(handoffId);
    const again = await retry(handoffId);
    const moves = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, handoffRetryKey(applicationId, handoffId)));
    expect([again, moves.length]).toEqual([
      { ok: true, value: { applicationId, replayed: true } },
      1,
    ]);
  });

  it("gives the retry its own same-day pipeline run key", async () => {
    const handoffId = await stoppedOnForm(false);
    await retry(handoffId);
    const work = await readPipelineWork(db, candidateId, applicationId);
    expect(work.toPrepare).toEqual([{ applicationId, rounds: 0, resumeKey: handoffId }]);
    expect((await readPipelineWork(db, candidateId, randomUUID())).toPrepare).toEqual([]);
  });

  it("refuses a stop after submit was pressed without Paul's word that it didn't go through, moving nothing", async () => {
    const handoffId = await stoppedOnForm(true);
    expect([await retry(handoffId), await outcomeOf(handoffId), await statusNow()]).toEqual([
      { ok: false, error: { kind: "MayHaveGone" } },
      undefined,
      "needs_human",
    ]);
  });

  it("sends a pressed stop back as retry_not_sent on Paul's word that it didn't go through", async () => {
    const handoffId = await stoppedOnForm(true);
    expect([await retry(handoffId, true), await outcomeOf(handoffId), await statusNow()]).toEqual([
      { ok: true, value: { applicationId, replayed: false } },
      "retry_not_sent",
      "queued",
    ]);
  });

  it("refuses a handoff Paul already closed another way", async () => {
    const handoffId = await stoppedOnForm(false);
    await resolveHandoff(db, { candidateId, handoffId, outcome: "submitted" });
    expect(await retry(handoffId)).toEqual({ ok: false, error: { kind: "AlreadyResolved" } });
  });

  it("refuses once the application no longer waits on Paul, closing nothing", async () => {
    const handoffId = await stoppedOnForm(false);
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "needs_human",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    expect([await retry(handoffId), await outcomeOf(handoffId)]).toEqual([
      { ok: false, error: { kind: "NotNeedsHuman" } },
      undefined,
    ]);
  });

  it("refuses an unknown handoff id", async () => {
    expect(await retry(randomUUID())).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("the database's guard on a retry", () => {
  it("refuses a retry outcome written straight in after a press", async () => {
    const handoffId = await stoppedOnForm(true);
    expect(await rawRetry(handoffId, "retry")).toBe(CHECK_VIOLATION);
  });

  it("takes retry_not_sent after a press, which only Paul's own word writes", async () => {
    const handoffId = await stoppedOnForm(true);
    expect(await rawRetry(handoffId, "retry_not_sent")).toBeNull();
  });

  it("refuses a retry outcome on an account step's handoff", async () => {
    const claimed = await claimFor(applicationId);
    if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
    const claimId = claimed.value.submission.submissionId;
    await recordNeedsHuman(db, candidateId, claimId, "account", APPLY_URL, undefined, "account");
    const [h] = await db
      .select({ id: applyHandoff.id })
      .from(applyHandoff)
      .where(eq(applyHandoff.submissionId, claimId));
    if (!h) throw new Error("no handoff");
    expect([await rawRetry(h.id, "retry"), await retry(h.id)]).toEqual([
      CHECK_VIOLATION,
      { ok: false, error: { kind: "AccountStage" } },
    ]);
  });

  it("refuses the move back to queued when its key names a handoff not closed as a retry", async () => {
    const handoffId = await stoppedOnForm(true);
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "needs_human",
      to: "queued",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "handoff_retry",
      idempotencyKey: handoffRetryKey(applicationId, handoffId),
    });
    expect([moved.ok ? "moved" : moved.error.kind, await statusNow()]).toEqual([
      "NotAccountReady",
      "needs_human",
    ]);
  });
});

describe("the next round after a retry", () => {
  it("never claims again under the stopped run's own approval", async () => {
    const handoffId = await stoppedOnForm(true);
    await retry(handoffId, true);
    const spent = lastDecision;
    const again = await claimSubmission(db, {
      candidateId,
      applicationId,
      decisionId: spent,
      ats: "greenhouse",
      postingId: POSTING,
    });
    expect(again.ok && [again.value.claimed, again.value.submission.decisionId]).toEqual([
      false,
      spent,
    ]);
  });

  it("claims under a new approval once the stop was sent back", async () => {
    await retry(await stoppedOnForm(false));
    const next = await claimFor(applicationId);
    expect(next.ok && next.value.claimed).toBe(true);
  });

  it("replays the stopped claim while the form's stop is still open", async () => {
    await stoppedOnForm(false);
    const again = await claimFor(applicationId);
    expect(again.ok && [again.value.claimed, again.value.submission.status]).toEqual([
      false,
      "needs_human",
    ]);
  });

  it("lets a raw second row in only after the stop was sent back", async () => {
    const handoffId = await stoppedOnForm(false);
    const insertSecond = async () =>
      (await sqlState(
        db.insert(applySubmission).values({
          candidateId,
          applicationId,
          decisionId: await approvedDecision(),
          ats: "greenhouse",
          requisitionKey: `greenhouse:raw-${randomUUID()}`,
          idempotencyKey: `raw:${randomUUID()}`,
          status: "in_progress",
          startedAt: NOW,
        }),
      )) ?? "stored";
    const before = await insertSecond();
    await retry(handoffId);
    expect([before, await insertSecond()]).toEqual([UNIQUE_VIOLATION, "stored"]);
  });
});

describe("the Gate after Paul said a run didn't go through", () => {
  it("never lets a rule send a later round of that application", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const handoffId = await stoppedOnForm(true, fx.applicationId);
    expect(await rawRetry(handoffId, "retry_not_sent")).toBeNull();
    await setGateClock(db, new Date(NOW.getTime() + 60 * 60_000));
    const filed = await fx.file({ packageId: randomUUID() });
    expect([
      await applicationSentBackByPaul(db, candidateId, fx.applicationId),
      filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error,
    ]).toEqual([true, [{ auto: false, why: "sent_back_by_you" }, null]]);
  });

  it("lets the database refuse a profile-rule decision written straight in after retry_not_sent", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const handoffId = await stoppedOnForm(true, fx.applicationId);
    expect(await rawRetry(handoffId, "retry_not_sent")).toBeNull();
    await setGateClock(db, new Date(NOW.getTime() + 60 * 60_000));
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  it("lets the database take that decision when nothing was sent back", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    await pauseProfileSend(true);
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    await pauseProfileSend(false);
    await expect(forgeProfileDecision(filed.value.requestId)).resolves.toBeUndefined();
  });

  // Paul may have submitted on the site himself from "Open the site" or Pre-fill (the reviewer's
  // case): a plain retry is no proof that nothing went out.
  it("never lets a rule send a later round after a plain retry either", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const handoffId = await stoppedOnForm(false, fx.applicationId);
    expect(await rawRetry(handoffId, "retry")).toBeNull();
    await setGateClock(db, new Date(NOW.getTime() + 60 * 60_000));
    const filed = await fx.file({ packageId: randomUUID() });
    expect([
      await applicationSentBackByPaul(db, candidateId, fx.applicationId),
      filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error,
    ]).toEqual([true, [{ auto: false, why: "sent_back_by_you" }, null]]);
  });

  it("lets the database refuse a profile-rule decision written straight in after a plain retry", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const handoffId = await stoppedOnForm(false, fx.applicationId);
    expect(await rawRetry(handoffId, "retry")).toBeNull();
    await setGateClock(db, new Date(NOW.getTime() + 60 * 60_000));
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });
});

describe("the feed's words for a retry", () => {
  it("says Paul sent the application back and, for a pressed stop, that it didn't go through", () => {
    const line = (outcome: string) =>
      feedLine({
        type: "handoff.resolved",
        actor: "user",
        reason: "",
        payload: { applicationId, outcome },
      } as never);
    expect([line("retry"), line("retry_not_sent")]).toEqual([
      "You asked for an application to be prepared again",
      "You said an application didn't go through and asked for it again",
    ]);
  });
});

// A policy decision under the built-in rule written straight to the table, past every check in
// code: only the commit-time check stands between it and a send.
async function forgeProfileDecision(requestId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into approval_decision
        (candidate_id, request_id, decision, decided_by, rule_name, decided_at, effective_at)
      values (${candidateId}, ${requestId}, 'approved', 'policy', 'Your profile only', now(), now())
    `);
  });
}

// Pausing the built-in rule while filing, so the request waits undecided for the forged decision.
async function pauseProfileSend(paused: boolean): Promise<void> {
  const set = await setKillSwitch(db, {
    candidateId,
    subsystem: "agent:profile-send",
    enabled: !paused,
    actor: "user",
    reason: "test",
  });
  if (!set.ok) throw new Error("switch not set");
}
