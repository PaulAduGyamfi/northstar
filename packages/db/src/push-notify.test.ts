import { randomUUID } from "node:crypto";
import {
  CandidateId,
  MAX_RECEIPT_CONFIRM_MINUTES,
  type NeedsHumanReason,
  PUSH_HANDOFF_REASONS,
  PUSH_MAY_HAVE_GONE,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordAlertHeld, recordFreshAlert } from "./alert-write.js";
import { claimSubmission, recordNeedsHuman, recordSubmitPressed } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { recordDeadLetter } from "./dead-letter-write.js";
import {
  HANDOFF_REASONS,
  listOpenHandoffs,
  MAY_HAVE_GONE_REASONS,
  resolveHandoff,
} from "./handoff-write.js";
import { claimLiveCheckNotification, liveCheckNotifyKey } from "./push-event-write.js";
import {
  claimFreshJobNotification,
  claimHandoffNotification,
  ENDING_PUSH_WINDOW_HOURS,
  FRESH_PUSH_WINDOW_MINUTES,
  freshJobNotifyKey,
  handoffNotifyKey,
  readFreshAlertsToNotify,
  readHandoffsToNotify,
  readStalePushClaims,
  recordPushResult,
} from "./push-notify-write.js";
import { pushNotification } from "./push-schema.js";
import { application, domainEvent, job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The handoff notifier's records (NS-193 slice 3) on the real write paths, PGlite. Synthetic jobs
// and example.com links only.

const NOW = new Date("2026-11-25T12:00:00Z");
const APPLY_URL = "https://boards.greenhouse.io/globex/jobs/123";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${NOW.toISOString()}, false)`);
});

afterEach(async () => {
  await close();
});

// A claimed, in-progress submission for a synthetic approved application.
async function inProgress(): Promise<{ submissionId: string; applicationId: string }> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "awaiting_approval" })
    .returning();
  if (!a) throw new Error("no application");
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: "c".repeat(64),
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
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId: a.id,
    decisionId: outcome.value.decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claimed.ok || !("claimed" in claimed.value)) throw new Error("not claimed");
  return { submissionId: claimed.value.submission.submissionId, applicationId: a.id };
}

// An open handoff (a CAPTCHA stopped a Greenhouse form); its id.
async function openHandoff(): Promise<string> {
  const { submissionId } = await inProgress();
  const r = await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
  if (!r.ok) throw new Error("needs_human not recorded");
  const open = await listOpenHandoffs(db, candidateId);
  const h = open.find((o) => o.submissionId === submissionId);
  if (!h) throw new Error("no handoff");
  return h.handoffId;
}

describe("readHandoffsToNotify (NS-193 slice 3)", () => {
  it("lists an open handoff with its application, ATS and challenge, and nothing else about it", async () => {
    const handoffId = await openHandoff();
    const [h] = await listOpenHandoffs(db, candidateId);
    expect(await readHandoffsToNotify(db, candidateId)).toEqual([
      // NS-602: the application's id, so the push opens its page.
      { handoffId, applicationId: h?.applicationId, ats: "greenhouse", reason: "captcha" },
    ]);
  });

  // NS-383 slice 2: every reason a handoff opens for is pushed, not only the challenges.
  it("lists a handoff for required fields the package didn't fill", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, ["q"]);
    const [h] = await listOpenHandoffs(db, candidateId);
    expect(await readHandoffsToNotify(db, candidateId)).toEqual([
      {
        handoffId: h?.handoffId,
        applicationId: h?.applicationId,
        ats: "greenhouse",
        reason: "unmapped_required",
      },
    ]);
  });

  it("lists a handoff for a stop after the browser was reached, such as no receipt", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "no_confirmation", APPLY_URL);
    expect((await readHandoffsToNotify(db, candidateId)).map((h) => h.reason)).toEqual([
      "no_confirmation",
    ]);
  });

  it("leaves out a stop's handoff opened over a day ago, so no backlog is pushed", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "form_changed", APPLY_URL);
    const later = new Date(
      NOW.getTime() + (ENDING_PUSH_WINDOW_HOURS * 60 + 1) * 60_000,
    ).toISOString();
    await db.execute(sql`select set_config('northstar.gate_test_now', ${later}, false)`);
    expect(await readHandoffsToNotify(db, candidateId)).toEqual([]);
  });

  it("still lists a challenge's handoff opened over a day ago", async () => {
    const handoffId = await openHandoff();
    const later = new Date(
      NOW.getTime() + (ENDING_PUSH_WINDOW_HOURS * 60 + 1) * 60_000,
    ).toISOString();
    await db.execute(sql`select set_config('northstar.gate_test_now', ${later}, false)`);
    expect((await readHandoffsToNotify(db, candidateId)).map((h) => h.handoffId)).toEqual([
      handoffId,
    ]);
  });

  it("refuses to claim a stop's handoff opened over a day ago, whatever id it is given", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "form_changed", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    const later = new Date(
      NOW.getTime() + (ENDING_PUSH_WINDOW_HOURS * 60 + 1) * 60_000,
    ).toISOString();
    await db.execute(sql`select set_config('northstar.gate_test_now', ${later}, false)`);
    expect(await claimHandoffNotification(db, candidateId, h.handoffId)).toEqual({
      kind: "not_found",
    });
  });

  it("claims a stop's handoff inside its day", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "form_changed", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    expect((await claimHandoffNotification(db, candidateId, h.handoffId)).kind).toBe("claimed");
  });

  it("pushes exactly the reasons a handoff opens for, and asks to check on the same ones", () => {
    expect([...HANDOFF_REASONS]).toEqual([...PUSH_HANDOFF_REASONS]);
    expect([...MAY_HAVE_GONE_REASONS]).toEqual([...PUSH_MAY_HAVE_GONE]);
  });

  it("leaves out a handoff Paul resolved", async () => {
    const handoffId = await openHandoff();
    // "gave_up" needs no status move first ("submitted" waits for needs_human), so the
    // handoff really is resolved here.
    const resolved = await resolveHandoff(db, { candidateId, handoffId, outcome: "gave_up" });
    if (!resolved.ok) throw new Error(resolved.error.kind);
    expect(await readHandoffsToNotify(db, candidateId)).toEqual([]);
  });

  it("leaves out a handoff already claimed", async () => {
    const handoffId = await openHandoff();
    await claimHandoffNotification(db, candidateId, handoffId);
    expect(await readHandoffsToNotify(db, candidateId)).toEqual([]);
  });
});

describe("claimHandoffNotification (NS-193 slice 3)", () => {
  it("claims a handoff once, however many times it is asked", async () => {
    const handoffId = await openHandoff();
    const first = await claimHandoffNotification(db, candidateId, handoffId);
    const second = await claimHandoffNotification(db, candidateId, handoffId);
    expect([first.kind, second.kind]).toEqual(["claimed", "already_claimed"]);
    const claims = await db
      .select({ itemKey: pushNotification.itemKey })
      .from(pushNotification)
      .where(eq(pushNotification.candidateId, candidateId));
    expect(claims).toEqual([{ itemKey: handoffNotifyKey(handoffId) }]);
  });

  it("claims nothing for a handoff Paul resolved", async () => {
    const handoffId = await openHandoff();
    await resolveHandoff(db, { candidateId, handoffId, outcome: "gave_up" });
    expect(await claimHandoffNotification(db, candidateId, handoffId)).toEqual({
      kind: "resolved",
    });
  });

  it("claims nothing for a handoff that isn't the candidate's", async () => {
    const handoffId = await openHandoff();
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await claimHandoffNotification(db, other, handoffId)).toEqual({ kind: "not_found" });
  });
});

// The post-submit mail-receipt grace window (NS-604, ADR-0102): a pressed may-have-gone stop is
// held back from the push until T+N after its latest press, so the receipt reconciliation (NS-427)
// can clear it silently first; at the deadline it is escalated. Status is never advanced here.
describe("the receipt-confirmation grace window (NS-604)", () => {
  const GRACE = 120;
  // A pressed stop at NOW: inProgress claims, recordSubmitPressed stamps the press at the Gate's
  // clock (NOW), then recordNeedsHuman ends it may-have-gone. Its handoff id and application.
  async function pressedStop(
    reason: NeedsHumanReason,
  ): Promise<{ handoffId: string; applicationId: string }> {
    const { submissionId } = await inProgress();
    const pressed = await recordSubmitPressed(db, candidateId, submissionId);
    if (!pressed.ok) throw new Error("press not recorded");
    const r = await recordNeedsHuman(db, candidateId, submissionId, reason, APPLY_URL);
    if (!r.ok) throw new Error("needs_human not recorded");
    const h = (await listOpenHandoffs(db, candidateId)).find(
      (o) => o.submissionId === submissionId,
    );
    if (!h) throw new Error("no handoff");
    return { handoffId: h.handoffId, applicationId: h.applicationId };
  }
  // The Gate's clock `minutes` after NOW.
  const advance = (minutes: number) =>
    db.execute(
      sql`select set_config('northstar.gate_test_now', ${new Date(NOW.getTime() + minutes * 60_000).toISOString()}, false)`,
    );
  const statusOf = async (applicationId: string) =>
    (
      await db
        .select({ status: application.status })
        .from(application)
        .where(eq(application.id, applicationId))
    )[0]?.status;

  it("holds back a pressed may-have-gone handoff within its grace window, then surfaces it", async () => {
    const { handoffId } = await pressedStop("no_confirmation");
    expect(await readHandoffsToNotify(db, candidateId, GRACE)).toEqual([]);
    await advance(GRACE + 1);
    expect((await readHandoffsToNotify(db, candidateId, GRACE)).map((h) => h.handoffId)).toEqual([
      handoffId,
    ]);
  });

  it("claims a pressed may-have-gone handoff only once its grace window has elapsed", async () => {
    const { handoffId } = await pressedStop("driver_error");
    expect((await claimHandoffNotification(db, candidateId, handoffId, GRACE)).kind).toBe(
      "not_found",
    );
    await advance(GRACE + 1);
    expect((await claimHandoffNotification(db, candidateId, handoffId, GRACE)).kind).toBe(
      "claimed",
    );
  });

  it("never advances the application's status while a pressed stop waits, and not at the deadline (NS-436)", async () => {
    const { applicationId } = await pressedStop("no_confirmation");
    const held = await statusOf(applicationId);
    await advance(GRACE + 1);
    const atDeadline = await statusOf(applicationId);
    // recordNeedsHuman marks the submission row needs_human and opens the handoff; it never
    // transitions the application (that is transitionApplication's job, not called here), so the
    // row stays awaiting_approval. The guarantee: a pressed stop with no receipt is never submitted.
    expect([held, atDeadline]).toEqual(["awaiting_approval", "awaiting_approval"]);
    expect([held, atDeadline]).not.toContain("submitted");
  });

  it("surfaces only ids and codes for a may-have-gone stop, never mail text", async () => {
    const { handoffId, applicationId } = await pressedStop("no_confirmation");
    await advance(GRACE + 1);
    expect(await readHandoffsToNotify(db, candidateId, GRACE)).toEqual([
      { handoffId, applicationId, ats: "greenhouse", reason: "no_confirmation" },
    ]);
  });

  it("caps the grace window at the ending push window", () => {
    expect(MAX_RECEIPT_CONFIRM_MINUTES).toBe(ENDING_PUSH_WINDOW_HOURS * 60);
  });
});

describe("recordPushResult (NS-193 slice 3)", () => {
  async function claimed(): Promise<{ handoffId: string; notificationId: string }> {
    const handoffId = await openHandoff();
    const c = await claimHandoffNotification(db, candidateId, handoffId);
    if (c.kind !== "claimed") throw new Error("not claimed");
    return { handoffId, notificationId: c.notificationId };
  }

  it("records a sent push once, with a fixed-word feed line and counts only", async () => {
    const { handoffId, notificationId } = await claimed();
    const input = { candidateId, notificationId, handoffId, sent: 1, gone: 1, rejected: 0 };
    expect([await recordPushResult(db, input), await recordPushResult(db, input)]).toEqual([
      { recorded: true },
      { recorded: false },
    ]);
    const events = await db
      .select({ type: domainEvent.type, reason: domainEvent.reason, payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.aggregate, `apply_handoff:${handoffId}`));
    expect(events.filter((e) => e.type.startsWith("push."))).toEqual([
      {
        type: "push.sent",
        reason: "Sent you a notification: an application needs you to finish it",
        payload: { notificationId, sent: 1, gone: 1, rejected: 0 },
      },
    ]);
  });

  it("records a push no browser took as not delivered", async () => {
    const { handoffId, notificationId } = await claimed();
    await recordPushResult(db, {
      candidateId,
      notificationId,
      handoffId,
      sent: 0,
      gone: 0,
      rejected: 1,
    });
    const [event] = await db
      .select({ type: domainEvent.type })
      .from(domainEvent)
      .where(eq(domainEvent.type, "push.not_delivered"));
    expect(event).toEqual({ type: "push.not_delivered" });
  });
});

// Moves the Gate's clock to twenty minutes after the real one: claims are stamped by now().
const laterByTwentyMinutes = () =>
  db.execute(
    sql`select set_config('northstar.gate_test_now', ${new Date(Date.now() + 20 * 60_000).toISOString()}, false)`,
  );

describe("readStalePushClaims (NS-193 slice 3)", () => {
  it("lists a claim with no result once its lease has passed, and not before", async () => {
    const handoffId = await openHandoff();
    const c = await claimHandoffNotification(db, candidateId, handoffId);
    if (c.kind !== "claimed") throw new Error("not claimed");
    expect(await readStalePushClaims(db, candidateId)).toEqual([]);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await laterByTwentyMinutes();
    expect(await readStalePushClaims(db, candidateId)).toEqual([
      { notificationId: c.notificationId, itemKey: handoffNotifyKey(handoffId) },
    ]);
  });

  it("never lists a claim again once its outcome_unknown letter is stored", async () => {
    const handoffId = await openHandoff();
    const c = await claimHandoffNotification(db, candidateId, handoffId);
    if (c.kind !== "claimed") throw new Error("not claimed");
    await laterByTwentyMinutes();
    await recordDeadLetter(db, {
      candidateId,
      kind: "push.notify",
      subject: `apply_handoff:${handoffId}`,
      reasonCode: "outcome_unknown",
      attempts: 1,
      idempotencyKey: `push:${c.notificationId}:unknown`,
    });
    expect(await readStalePushClaims(db, candidateId)).toEqual([]);
  });

  it("never lists a claim whose result is recorded", async () => {
    const handoffId = await openHandoff();
    const c = await claimHandoffNotification(db, candidateId, handoffId);
    if (c.kind !== "claimed") throw new Error("not claimed");
    await recordPushResult(db, {
      candidateId,
      notificationId: c.notificationId,
      handoffId,
      sent: 1,
      gone: 0,
      rejected: 0,
    });
    await laterByTwentyMinutes();
    expect(await readStalePushClaims(db, candidateId)).toEqual([]);
  });
});

// A fresh-job alert recorded `minutesAgo` before NOW by the alert pass (alert-write.ts), for a job
// id that exists only in the event: the notifier reads events, never the job row.
async function freshAlert(
  minutesAgo = 5,
  extra: { score?: number; ageMinutes?: number } = {},
): Promise<string> {
  const jobId = randomUUID();
  await recordFreshAlert(db, {
    candidateId,
    jobId,
    score: extra.score ?? 88,
    ageMinutes: extra.ageMinutes ?? 12,
    tier: 2,
    now: new Date(NOW.getTime() - minutesAgo * 60_000),
    wasHeld: false,
  });
  return jobId;
}

describe("readFreshAlertsToNotify (NS-199 item 1)", () => {
  it("lists a recent alert with its job id, age and fit score only", async () => {
    const jobId = await freshAlert(5);
    expect(await readFreshAlertsToNotify(db, candidateId)).toEqual([{ jobId, age: 12, fit: 88 }]);
  });

  it("never lists an alert held for quiet hours that hasn't been released", async () => {
    await recordAlertHeld(db, {
      candidateId,
      jobId: randomUUID(),
      score: 90,
      ageMinutes: 3,
      tier: 2,
      now: NOW,
    });
    expect(await readFreshAlertsToNotify(db, candidateId)).toEqual([]);
  });

  it("never lists an alert older than the window, so a first subscription sends no backlog", async () => {
    await freshAlert(FRESH_PUSH_WINDOW_MINUTES + 1);
    const recent = await freshAlert(FRESH_PUSH_WINDOW_MINUTES - 1);
    expect((await readFreshAlertsToNotify(db, candidateId)).map((a) => a.jobId)).toEqual([recent]);
  });

  it("never lists an alert already claimed", async () => {
    const jobId = await freshAlert(5);
    await claimFreshJobNotification(db, candidateId, jobId);
    expect(await readFreshAlertsToNotify(db, candidateId)).toEqual([]);
  });

  it("lists the oldest first", async () => {
    const newer = await freshAlert(2);
    const older = await freshAlert(30);
    expect((await readFreshAlertsToNotify(db, candidateId)).map((a) => a.jobId)).toEqual([
      older,
      newer,
    ]);
  });

  it("says a day for a released alert older than a push names", async () => {
    const jobId = await freshAlert(5, { ageMinutes: 2 * 24 * 60 });
    expect(await readFreshAlertsToNotify(db, candidateId)).toEqual([
      { jobId, age: 24 * 60, fit: 88 },
    ]);
  });

  it("leaves out an alert whose id or numbers don't fit a push, never guessing them", async () => {
    for (const [jobId, score] of [
      ["not-a-uuid", 88],
      [randomUUID(), 88.5],
      [randomUUID(), 101],
    ] as const) {
      await db.insert(domainEvent).values({
        id: randomUUID(),
        candidateId,
        aggregate: `job:${jobId}`,
        type: "job.fresh_alert",
        actor: "system",
        reason: "Posted 5 min ago · Fit 88 · ready to approve",
        inputsSummary: "",
        payload: { jobId, score, ageMinutes: 5, tier: 2, wasHeld: false },
        links: [],
        traceId: null,
        idempotencyKey: `job.fresh_alert:${jobId}`,
        occurredAt: new Date(NOW.getTime() - 5 * 60_000),
      });
    }
    const good = await freshAlert(5);
    expect(await readFreshAlertsToNotify(db, candidateId)).toEqual([
      { jobId: good, age: 12, fit: 88 },
    ]);
  });

  it("never lists another candidate's alert", async () => {
    await freshAlert(5);
    const other = await seedApplication(db, "queued");
    expect(await readFreshAlertsToNotify(db, CandidateId.parse(other.candidateId))).toEqual([]);
  });
});

describe("claimFreshJobNotification (NS-199 item 1)", () => {
  it("claims a job's alert once, however many times it is asked", async () => {
    const jobId = await freshAlert(5);
    const first = await claimFreshJobNotification(db, candidateId, jobId);
    const second = await claimFreshJobNotification(db, candidateId, jobId);
    expect([first.kind, second.kind]).toEqual(["claimed", "already_claimed"]);
    const claims = await db
      .select({ itemKey: pushNotification.itemKey })
      .from(pushNotification)
      .where(eq(pushNotification.candidateId, candidateId));
    expect(claims).toEqual([{ itemKey: freshJobNotifyKey(jobId) }]);
  });

  it("claims nothing for an alert older than the window, whatever id the caller passes", async () => {
    const jobId = await freshAlert(FRESH_PUSH_WINDOW_MINUTES + 1);
    expect(await claimFreshJobNotification(db, candidateId, jobId)).toEqual({
      kind: "not_found",
    });
  });

  it("claims nothing for a job with no alert", async () => {
    expect(await claimFreshJobNotification(db, candidateId, randomUUID())).toEqual({
      kind: "not_found",
    });
  });

  it("claims nothing for another candidate's alert", async () => {
    const jobId = await freshAlert(5);
    const other = await seedApplication(db, "queued");
    expect(
      await claimFreshJobNotification(db, CandidateId.parse(other.candidateId), jobId),
    ).toEqual({ kind: "not_found" });
  });
});

describe("recordPushResult for a fresh job (NS-199 item 1)", () => {
  it("records the outcome on the job, with a fixed-word feed line and counts only", async () => {
    const jobId = await freshAlert(5);
    const claim = await claimFreshJobNotification(db, candidateId, jobId);
    if (claim.kind !== "claimed") throw new Error(claim.kind);
    const input = { candidateId, notificationId: claim.notificationId, jobId, gone: 0 };
    await recordPushResult(db, { ...input, sent: 1, rejected: 0 });
    await recordPushResult(db, { ...input, sent: 0, rejected: 1 });
    const events = await db
      .select({
        type: domainEvent.type,
        aggregate: domainEvent.aggregate,
        reason: domainEvent.reason,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(eq(domainEvent.aggregate, `job:${jobId}`));
    expect(events.filter((e) => e.type.startsWith("push."))).toEqual([
      {
        type: "push.sent",
        aggregate: `job:${jobId}`,
        reason: "Sent you a notification: a fresh job fits you",
        payload: { notificationId: claim.notificationId, sent: 1, gone: 0, rejected: 0 },
      },
    ]);
  });
});

describe("claimLiveCheckNotification (NS-602 item 1)", () => {
  it("claims a check's push once for the submission in progress, under its own key", async () => {
    const { submissionId, applicationId } = await inProgress();
    const first = await claimLiveCheckNotification(db, candidateId, applicationId);
    const second = await claimLiveCheckNotification(db, candidateId, applicationId);
    const keys = await db
      .select({ itemKey: pushNotification.itemKey })
      .from(pushNotification)
      .where(eq(pushNotification.candidateId, candidateId));
    expect([first.kind, second.kind, keys]).toEqual([
      "claimed",
      "already_claimed",
      [{ itemKey: liveCheckNotifyKey(submissionId) }],
    ]);
  });

  it("claims nothing once the submission has ended", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    expect(await claimLiveCheckNotification(db, candidateId, applicationId)).toEqual({
      kind: "not_found",
    });
  });

  it("claims nothing for another candidate's application or an id that isn't one", async () => {
    const { applicationId } = await inProgress();
    const other = await seedApplication(db, "awaiting_approval");
    expect([
      await claimLiveCheckNotification(db, CandidateId.parse(other.candidateId), applicationId),
      await claimLiveCheckNotification(db, candidateId, "../evil"),
    ]).toEqual([{ kind: "not_found" }, { kind: "not_found" }]);
  });

  it("records its result on the application with fixed words, never the site", async () => {
    const { applicationId } = await inProgress();
    const claimed = await claimLiveCheckNotification(db, candidateId, applicationId);
    if (claimed.kind !== "claimed") throw new Error("not claimed");
    await recordPushResult(db, {
      candidateId,
      notificationId: claimed.notificationId,
      liveCheckApplicationId: applicationId,
      sent: 1,
      gone: 0,
      rejected: 0,
    });
    const [e] = await db
      .select({
        aggregate: domainEvent.aggregate,
        type: domainEvent.type,
        reason: domainEvent.reason,
      })
      .from(domainEvent)
      .where(eq(domainEvent.type, "push.sent"));
    expect(e).toEqual({
      aggregate: `application:${applicationId}`,
      type: "push.sent",
      reason: "Sent you a notification: a job site's check was waiting for you",
    });
  });

  it("the claim key takes a live check (migration 0201)", async () => {
    const key = liveCheckNotifyKey(randomUUID());
    await db.insert(pushNotification).values({ candidateId, itemKey: key });
    const rows = await db
      .select({ itemKey: pushNotification.itemKey })
      .from(pushNotification)
      .where(eq(pushNotification.itemKey, key));
    expect(rows).toEqual([{ itemKey: key }]);
  });
});
