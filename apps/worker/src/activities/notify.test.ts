import { randomUUID } from "node:crypto";
import {
  claimSubmission,
  type Db,
  decideApprovals,
  type LivePushSubscription,
  listOpenDeadLetters,
  listOpenHandoffs,
  liveCheckNotifyKey,
  moveByMail,
  pushSchema,
  readEventsAfter,
  readLivePushSubscriptions,
  readRepliesToNotify,
  recordAlertHeld,
  recordDeadLetter,
  recordFreshAlert,
  recordMailClassification,
  recordMailLink,
  recordMailStatusProposal,
  recordNeedsHuman,
  requestApproval,
  resolveHandoff,
  schema,
  setKillSwitch,
  subscribePush,
  transitionApplication,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import {
  type ApplicationId,
  CandidateId,
  type NeedsHumanReason,
  type PushPayload,
} from "@northstar/domain";
import { PushError, PushHeldBack, type PushResult } from "@northstar/gateways";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbNotifyPorts } from "../notify-ports.js";
import { type NotifyPorts, notifyPass } from "./notify.js";

// The handoff notifier (NS-193 slice 3) on the real write paths (PGlite), with the push service
// faked: nothing leaves the process. Synthetic jobs, example.com links and invented keys only.

const NOW = new Date("2026-11-25T12:00:00Z");
const APPLY_URL = "https://boards.greenhouse.io/globex/jobs/123";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
// The Gate's clock for this test: each opened handoff moves it on (see openHandoff).
let clock: Date;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  clock = NOW;
  await setGateClock(db, clock);
});
afterEach(() => close());

// Each open handoff's application (NS-602: its push opens that application's page).
const applicationOf = new Map<string, string>();

// An open handoff: a CAPTCHA stopped a claimed Greenhouse submission. Its id.
async function openHandoff(reason: NeedsHumanReason = "captcha"): Promise<string> {
  // Two minutes on per handoff: the Apply ledger keeps 90 s between submissions (Paced).
  clock = new Date(clock.getTime() + 2 * 60_000);
  await setGateClock(db, clock);
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId,
      companyId,
      title: "Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(schema.application)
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
  const submissionId = claimed.value.submission.submissionId;
  await recordNeedsHuman(db, candidateId, submissionId, reason, APPLY_URL);
  const h = (await listOpenHandoffs(db, candidateId)).find((o) => o.submissionId === submissionId);
  if (!h) throw new Error("no handoff");
  applicationOf.set(h.handoffId, h.applicationId);
  return h.handoffId;
}

// A browser that turned notifications on (an invented key, never a real device's).
const subscribe = (device = "device-1") =>
  subscribePush(db, candidateId, {
    endpoint: `https://fcm.googleapis.com/fcm/send/${device}`,
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  });

type Sent = { endpoint: string; payload: PushPayload };

// The real ports with the push service faked: each push is recorded and answered `answer`.
function ports(answer: PushResult | Error = "sent"): { ports: NotifyPorts; sent: Sent[] } {
  const sent: Sent[] = [];
  const base = dbNotifyPorts(db, null);
  return {
    sent,
    ports: {
      ...base,
      send: async (_candidate, subscription: LivePushSubscription, payload: PushPayload) => {
        sent.push({ endpoint: subscription.endpoint, payload });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

const pushEvents = async () =>
  (await readEventsAfter(db, candidateId, 0n, 500))
    .map((e) => e.event)
    .filter(
      (e) =>
        e.type.startsWith("push.") &&
        e.type !== "push.subscribed" &&
        e.type !== "push.unsubscribed",
    )
    .map((e) => e.type);

const letters = async () =>
  (await listOpenDeadLetters(db, candidateId))
    .filter((l) => l.kind === "push.notify")
    .map((l) => l.reasonCode);

describe("notifyPass (NS-193 slice 3)", () => {
  it("sends one notification per handoff to each browser, even when the sender runs twice", async () => {
    const handoffId = await openHandoff();
    await subscribe("device-1");
    await subscribe("device-2");
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([first.notified, second.notified]).toEqual([1, 0]);
    expect(sent.map((s) => s.endpoint)).toEqual([
      "https://fcm.googleapis.com/fcm/send/device-1",
      "https://fcm.googleapis.com/fcm/send/device-2",
    ]);
    expect(sent[0]?.payload).toEqual({
      v: 1,
      kind: "handoff",
      id: handoffId,
      application: applicationOf.get(handoffId),
      ats: "greenhouse",
      reason: "captcha",
    });
    expect(await pushEvents()).toEqual(["push.sent"]);
  });

  it("sends a stop where the form may have gone out once, with its own reason (NS-383 slice 2)", async () => {
    const handoffId = await openHandoff("driver_error");
    await subscribe();
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([first.notified, second.notified]).toEqual([1, 0]);
    expect(sent.map((s) => s.payload)).toEqual([
      {
        v: 1,
        kind: "handoff",
        id: handoffId,
        application: applicationOf.get(handoffId),
        ats: "greenhouse",
        reason: "driver_error",
      },
    ]);
  });

  it("sends nothing for a handoff Paul resolved before the sender ran", async () => {
    const handoffId = await openHandoff();
    await subscribe();
    // "gave_up" needs no status move first ("submitted" waits for needs_human), so the
    // handoff really is resolved here.
    const resolved = await resolveHandoff(db, { candidateId, handoffId, outcome: "gave_up" });
    if (!resolved.ok) throw new Error(resolved.error.kind);
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect([sent, await pushEvents()]).toEqual([[], []]);
  });

  it("never puts the apply URL, company or job title in what it sends", async () => {
    await openHandoff();
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    const text = JSON.stringify(sent.map((s) => s.payload));
    expect(text).not.toContain("greenhouse.io");
    expect(text).not.toContain("Engineer");
    // The seeded company's name.
    expect(text).not.toContain("Example Corp");
    expect(text).not.toContain("https://");
  });

  it("claims nothing while no browser has notifications on, and sends once one does", async () => {
    await openHandoff();
    const { ports: p, sent } = ports();
    expect((await notifyPass(p, candidateId)).idle).toBe("no_browsers");
    await subscribe();
    await notifyPass(p, candidateId);
    expect(sent).toHaveLength(1);
  });

  it("claims nothing while the push kill switch is off", async () => {
    await openHandoff();
    await subscribe();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "push",
      enabled: false,
      actor: "user",
      reason: "Quiet for a while",
    });
    const { ports: p, sent } = ports();
    expect([(await notifyPass(p, candidateId)).idle, sent]).toEqual(["switched_off", []]);
  });

  it("does nothing at all while push isn't set up", async () => {
    await openHandoff();
    await subscribe();
    expect(await notifyPass(dbNotifyPorts(db, null), candidateId)).toEqual({
      notified: 0,
      undelivered: 0,
      unknown: 0,
      idle: "off",
    });
  });

  it("turns a push no browser took into a not_delivered dead letter, and never sends it again", async () => {
    await openHandoff();
    await subscribe();
    const failing = ports(new PushError("push service answered 503", 503));
    await notifyPass(failing.ports, candidateId);
    const working = ports();
    await notifyPass(working.ports, candidateId);
    expect([await pushEvents(), await letters(), working.sent]).toEqual([
      ["push.not_delivered"],
      ["not_delivered"],
      [],
    ]);
  });

  it("stops claiming once the breaker holds a handoff's every push back, so the rest wait", async () => {
    await openHandoff();
    await openHandoff();
    await subscribe();
    const held = ports(new PushHeldBack("breaker", null));
    await notifyPass(held.ports, candidateId);
    // One handoff used its push and is reported apart; the other is still waiting, unclaimed.
    expect([await letters(), held.sent.length]).toEqual([["push_paused"], 1]);
    const working = ports();
    await notifyPass(working.ports, candidateId);
    expect(working.sent).toHaveLength(1);
  });

  it("drops a browser the push service says is gone", async () => {
    await openHandoff();
    await subscribe();
    await notifyPass(ports("gone").ports, candidateId);
    expect(await readLivePushSubscriptions(db, candidateId)).toEqual([]);
  });

  it("reports a claim left without a result as outcome_unknown, once, and sends nothing", async () => {
    const handoffId = await openHandoff();
    await subscribe();
    // A run that died after its claim: the claim is taken, no push recorded.
    const { ports: p, sent } = ports();
    await p.claim(candidateId, handoffId);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([await letters(), sent]).toEqual([["outcome_unknown"], []]);
  });
});

// A fresh-job alert the alert pass recorded `minutesAgo` before the test's Gate clock, for a job id
// that exists only in the event (the notifier reads events, never the job row).
async function freshAlert(minutesAgo = 5): Promise<string> {
  const jobId = randomUUID();
  await recordFreshAlert(db, {
    candidateId,
    jobId,
    score: 88,
    ageMinutes: 12,
    tier: 2,
    now: new Date(clock.getTime() - minutesAgo * 60_000),
    wasHeld: false,
  });
  return jobId;
}

const letterSubjects = async () =>
  (await listOpenDeadLetters(db, candidateId))
    .filter((l) => l.kind === "push.notify")
    .map((l) => [l.reasonCode, l.subject]);

describe("notifyPass for fresh-job alerts (NS-199 item 1 slice 2)", () => {
  it("pushes a fresh alert once to each browser, even when the pass runs twice", async () => {
    const jobId = await freshAlert();
    await subscribe("device-1");
    await subscribe("device-2");
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([first.notified, second.notified]).toEqual([1, 0]);
    expect(sent.map((s) => s.payload)).toEqual([
      { v: 1, kind: "fresh_job", id: jobId, age: 12, fit: 88 },
      { v: 1, kind: "fresh_job", id: jobId, age: 12, fit: 88 },
    ]);
    expect(await pushEvents()).toEqual(["push.sent"]);
  });

  it("pushes a sent alert but never one held for quiet hours", async () => {
    await recordAlertHeld(db, {
      candidateId,
      jobId: randomUUID(),
      score: 90,
      ageMinutes: 3,
      tier: 2,
      now: clock,
    });
    const sentJob = await freshAlert();
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent.map((s) => ("id" in s.payload ? s.payload.id : null))).toEqual([sentJob]);
  });

  it("pushes an alert from the last hour but never an older one", async () => {
    await freshAlert(61);
    const recent = await freshAlert(5);
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent.map((s) => ("id" in s.payload ? s.payload.id : null))).toEqual([recent]);
  });

  it("claims nothing while push is switched off, then pushes once it is back on", async () => {
    await freshAlert();
    await subscribe();
    const off = {
      candidateId,
      subsystem: "push",
      actor: "user",
      reason: "Quiet for a while",
    } as const;
    await setKillSwitch(db, { ...off, enabled: false });
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent).toEqual([]);
    await setKillSwitch(db, { ...off, enabled: true, reason: "Back on" });
    await notifyPass(p, candidateId);
    expect(sent).toHaveLength(1);
  });

  it("pushes handoffs before fresh alerts, and a held-back handoff leaves the alert for later", async () => {
    await openHandoff();
    const jobId = await freshAlert();
    await subscribe();
    const held = ports(new PushHeldBack("breaker", null));
    await notifyPass(held.ports, candidateId);
    expect(held.sent.map((s) => s.payload.kind)).toEqual(["handoff"]);
    const working = ports();
    await notifyPass(working.ports, candidateId);
    expect(working.sent.map((s) => s.payload)).toEqual([
      { v: 1, kind: "fresh_job", id: jobId, age: 12, fit: 88 },
    ]);
  });

  it("turns a fresh alert no browser took into a not_delivered letter on the job", async () => {
    const jobId = await freshAlert();
    await subscribe();
    await notifyPass(ports(new PushError("push service answered 503", 503)).ports, candidateId);
    expect(await letterSubjects()).toEqual([["not_delivered", `job:${jobId}`]]);
  });

  it("reports a fresh alert's claim left without a result as outcome_unknown on the job, once", async () => {
    const jobId = await freshAlert();
    await subscribe();
    const { ports: p, sent } = ports();
    await p.claimFresh(candidateId, jobId);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([await letterSubjects(), sent]).toEqual([[["outcome_unknown", `job:${jobId}`]], []]);
  });
});

// An application Northstar sent (NS-374 item 23): a submitting application moved to submitted by
// the gateway, as the given kind of approval sent it. Its id.
async function sentApplication(via: "approved" | "handoff" = "approved"): Promise<string> {
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId,
      companyId,
      title: "Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(schema.application)
    .values({ candidateId, jobId: j.id, status: "submitting" })
    .returning();
  if (!a) throw new Error("no application");
  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: a.id as ApplicationId,
    from: "submitting",
    to: "submitted",
    actor: via === "handoff" ? "user" : "agent:apply",
    reason: "Submitted",
    inputsSummary: "test",
    links: [],
    idempotencyKey: randomUUID(),
    submittedVia: via,
  });
  if (!moved.ok) throw new Error(moved.error.kind);
  return a.id;
}

let nextMessage = 10;
// A company's email the link step tied to an application, sorted as the given kind. Its
// classification's id. Invented Gmail ids only.
async function replyTo(applicationId: string, kind: string): Promise<string> {
  const id = `18c3f0a2b4d6e8${String(nextMessage++)}`;
  await recordMailLink(db, {
    candidateId,
    message: { id, threadId: "18c3f0a2b4d6e8aa", receivedAt: new Date() },
    decision: {
      kind: "linked",
      applicationId,
      step: "tag",
      senderVerified: true,
      verifiedBy: "company",
    },
  });
  const seenReplies = new Set((await readRepliesToNotify(db, candidateId)).map((r) => r.replyId));
  const recorded = await recordMailClassification(db, {
    candidateId,
    gmailMessageId: id,
    result: { outcome: "classified", kind, stageSignal: "none", decidedBy: "rules" },
  });
  if (!recorded.ok) throw new Error("not recorded");
  // Its id, read through the push reader itself (empty for a kind that is never pushed).
  const listed = await readRepliesToNotify(db, candidateId);
  return listed.find((r) => !seenReplies.has(r.replyId))?.replyId ?? "";
}

describe("notifyPass: an application sent and a company's reply (NS-374 item 23)", () => {
  beforeEach(async () => {
    // The Gate's clock at the real time: these events are stamped by the database's now().
    await setGateClock(db, new Date());
  });

  it("pushes each once, the reply first, even when the pass runs twice", async () => {
    const applicationId = await sentApplication();
    const replyId = await replyTo(applicationId, "interview_request");
    await subscribe();
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([first.notified, second.notified, sent.map((s) => s.payload)]).toEqual([
      2,
      0,
      [
        { v: 1, kind: "reply", id: replyId, about: "interview" },
        { v: 1, kind: "applied", id: applicationId },
      ],
    ]);
    expect(await pushEvents()).toEqual(["push.sent", "push.sent"]);
  });

  it("never pushes Paul's own submission, a confirmation or recruiter mail", async () => {
    const own = await sentApplication("handoff");
    await replyTo(own, "confirmation");
    await replyTo(own, "recruiter_inbound");
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent).toEqual([]);
  });

  it("turns a reply and an application no browser took into letters on their own subjects", async () => {
    const applicationId = await sentApplication();
    const replyId = await replyTo(applicationId, "rejection");
    await subscribe();
    await notifyPass(ports(new PushError("push service answered 503", 503)).ports, candidateId);
    expect(await letterSubjects()).toEqual([
      ["not_delivered", `mail_classification:${replyId}`],
      ["not_delivered", `application:${applicationId}`],
    ]);
  });

  it("reports claims left without a result as outcome_unknown on their subjects, never re-sent", async () => {
    const applicationId = await sentApplication();
    const replyId = await replyTo(applicationId, "offer");
    await subscribe();
    const { ports: p, sent } = ports();
    await p.claimReply(candidateId, replyId);
    await p.claimApplied(candidateId, applicationId);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    expect([(await letterSubjects()).sort(), sent]).toEqual([
      [
        ["outcome_unknown", `application:${applicationId}`],
        ["outcome_unknown", `mail_classification:${replyId}`],
      ],
      [],
    ]);
  });
});

// An application Paul sent himself (so it has no "applied" push of its own) that a company's
// email then confirmed: by itself when the company's own domain vouched for it (`checked`), else
// a proposal waiting in the Inbox. Its id. Invented Gmail ids only.
async function confirmedApplication(checked: boolean): Promise<string> {
  const applicationId = await sentApplication("handoff");
  const gmailMessageId = `c0ffee${String(nextMessage++)}`;
  const done = checked
    ? await moveByMail(db, {
        candidateId,
        applicationId,
        gmailMessageId,
        kind: "confirmation",
        from: "submitted",
        to: "confirmed",
        by: "system",
      })
    : await recordMailStatusProposal(db, {
        candidateId,
        applicationId,
        gmailMessageId,
        kind: "confirmation",
        from: "submitted",
        to: "confirmed",
        reason: "sender_not_verified",
      });
  if (!done.ok) throw new Error("not confirmed");
  return applicationId;
}

describe("notifyPass: a company confirming an application (#794)", () => {
  beforeEach(async () => {
    // The Gate's clock at the real time: these events are stamped by the database's now().
    await setGateClock(db, new Date());
  });

  it("pushes a checked confirmation once, even when the pass runs twice", async () => {
    const applicationId = await confirmedApplication(true);
    await subscribe();
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([
      first.notified,
      second.notified,
      sent.map((s) => s.payload),
      await pushEvents(),
    ]).toEqual([
      1,
      0,
      [{ v: 1, kind: "confirmed", id: applicationId, checked: true }],
      ["push.sent"],
    ]);
  });

  it("pushes a proposal that an email may confirm an application as unchecked, and only that", async () => {
    const applicationId = await confirmedApplication(false);
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    // Not also counted in the "needs your attention" push: one email, one notification.
    expect(sent.map((s) => s.payload)).toEqual([
      { v: 1, kind: "confirmed", id: applicationId, checked: false },
    ]);
  });

  it("turns a confirmation no browser took into a letter on its application", async () => {
    const applicationId = await confirmedApplication(true);
    await subscribe();
    await notifyPass(ports(new PushError("push service answered 503", 503)).ports, candidateId);
    expect(await letterSubjects()).toEqual([["not_delivered", `application:${applicationId}`]]);
  });

  it("reports a confirmation's claim left without a result as outcome_unknown, never re-sent", async () => {
    const applicationId = await confirmedApplication(true);
    await subscribe();
    const { ports: p, sent } = ports();
    await p.claimConfirmed(candidateId, applicationId);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    expect([await letterSubjects(), sent]).toEqual([
      [["outcome_unknown", `application:${applicationId}`]],
      [],
    ]);
  });
});

describe("notifyPass: a live check's push (NS-602 item 1)", () => {
  it("reports a live check's claim left without a result as outcome_unknown on its submission, never re-sent", async () => {
    await subscribe();
    // The send path took this claim, then died before recording what came of it.
    const submissionId = randomUUID();
    await db
      .insert(pushSchema.pushNotification)
      .values({ candidateId, itemKey: liveCheckNotifyKey(submissionId) });
    const { ports: p, sent } = ports();
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([await letterSubjects(), sent]).toEqual([
      [["outcome_unknown", `apply_submission:${submissionId}`]],
      [],
    ]);
  });
});

describe("notifyPass: things that need Paul's attention (NS-374 item 23)", () => {
  beforeEach(async () => {
    // The Gate's clock at the real time: letters are stamped by the database's now().
    await setGateClock(db, new Date());
  });

  // A stuck item of a kind, as a producer records it.
  const stuck = async (kind: "pipeline.job" | "jobs.poll" | "push.notify") => {
    const recorded = await recordDeadLetter(db, {
      candidateId,
      kind,
      subject: `candidate:${candidateId}`,
      reasonCode: "test_failed",
      attempts: 3,
      idempotencyKey: randomUUID(),
    });
    if (!recorded.ok) throw new Error(recorded.error.kind);
  };

  it("pushes one notification counting everything waiting, once, even when the pass runs twice", async () => {
    await stuck("pipeline.job");
    await stuck("jobs.poll");
    await subscribe();
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    expect([first.notified, second.notified, sent.map((s) => s.payload)]).toEqual([
      1,
      0,
      [{ v: 1, kind: "attention", count: 2 }],
    ]);
    expect(await pushEvents()).toEqual(["push.sent"]);
  });

  it("waits an hour before the next one, so a new stuck item isn't pushed at once", async () => {
    await stuck("pipeline.job");
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    await stuck("jobs.poll");
    await notifyPass(p, candidateId);
    expect(sent.map((s) => s.payload)).toEqual([{ v: 1, kind: "attention", count: 1 }]);
  });

  it("never pushes about a push that didn't arrive", async () => {
    await stuck("push.notify");
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent).toEqual([]);
  });

  it("claims nothing while no browser listens, and pushes once one does", async () => {
    await stuck("pipeline.job");
    const { ports: p, sent } = ports();
    const idle = await notifyPass(p, candidateId);
    await subscribe();
    await notifyPass(p, candidateId);
    expect([idle.idle, sent.map((s) => s.payload)]).toEqual([
      "no_browsers",
      [{ v: 1, kind: "attention", count: 1 }],
    ]);
  });

  it("turns a push no browser took into one letter on Paul's own aggregate, never pushed again", async () => {
    await stuck("pipeline.job");
    await subscribe();
    const failing = ports(new PushError("push service answered 503", 503));
    await notifyPass(failing.ports, candidateId);
    await notifyPass(failing.ports, candidateId);
    expect([await letterSubjects(), failing.sent.length]).toEqual([
      [["not_delivered", `candidate:${candidateId}`]],
      1,
    ]);
  });

  it("claims and sends nothing while push is switched off", async () => {
    await stuck("pipeline.job");
    await subscribe();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "push",
      enabled: false,
      actor: "user",
      reason: "Quiet for a while",
    });
    const { ports: p, sent } = ports();
    const pass = await notifyPass(p, candidateId);
    expect([pass.idle, sent, (await p.attentionToNotify(candidateId)).length]).toEqual([
      "switched_off",
      [],
      1,
    ]);
  });

  it("reports a lost push of several items as one outcome_unknown letter on Paul's own aggregate", async () => {
    await stuck("pipeline.job");
    await stuck("jobs.poll");
    await subscribe();
    const { ports: p, sent } = ports();
    const listed = await p.attentionToNotify(candidateId);
    await p.claimAttention(
      candidateId,
      listed.map((a) => a.eventId),
    );
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    expect([await letterSubjects(), sent]).toEqual([
      [["outcome_unknown", `candidate:${candidateId}`]],
      [],
    ]);
  });
});

it("delivers one scheduled digest for a send and a checked receipt across two passes", async () => {
  const now = new Date();
  await setGateClock(db, now);
  await sentApplication("approved");
  await confirmedApplication(true);
  await subscribe();
  const { ports: p, sent } = ports();
  const digest = { ...dbNotifyPorts(db, null, "UTC"), send: p.send };
  const evening = new Date(now);
  if (now.getUTCHours() < 19) {
    await notifyPass(digest, candidateId);
    expect(sent).toEqual([]);
    evening.setUTCHours(19);
    await setGateClock(db, evening);
  }
  await notifyPass(digest, candidateId);
  await notifyPass(digest, candidateId);
  expect(sent.map((s) => s.payload)).toEqual([
    { v: 1, kind: "application_summary", sent: 1, confirmed: 1 },
  ]);
});
