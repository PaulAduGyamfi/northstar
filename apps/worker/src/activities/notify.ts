import type {
  AppliedToNotify,
  ApprovalToNotify,
  ClaimResult,
  ConfirmedToNotify,
  EventClaimResult,
  FreshAlertToNotify,
  HandoffToNotify,
  LivePushSubscription,
  PushCounts,
  PushSubject,
  ReplyToNotify,
  StaleClaim,
} from "@northstar/db";
import {
  CandidateId,
  PUSH_HANDOFF_REASONS,
  type PushHandoffReason,
  type PushPayload,
} from "@northstar/domain";
import { PushHeldBack, PushRequestError, type PushResult } from "@northstar/gateways";
import { ApplicationFailure } from "@temporalio/common";
import { NOTIFY_ATTEMPTS } from "../workflows/types.js";
import { pushApprovals } from "./notify-approvals.js";
import { scrubbed } from "./pipeline.js";

// The notifier's activities (NS-193 slice 3, ADR-0032 item 6; NS-199 item 1 slice 2; NS-204
// slice 2; NS-374 item 23): one pass that pushes each new open handoff, each request newly waiting
// in the Queue, each company's reply, each application Northstar sent, each new fresh-job alert and
// what needs his attention to Paul's browsers, at most once, and the dead letter for a pass
// that kept failing (RES-007). A push only shows fixed words and opens Today or the Queue: it
// acts on nothing, and never approves.
//
// At most once: an item's claim is taken before any push goes out, so a repeated pass, a retried
// activity or a second worker sends nothing more. A claim whose result was never recorded (the
// worker died in between) is reported as a dead letter, never pushed again. A push that no
// browser took is a dead letter too, so Paul sees it on /health.

export type NotifyPorts = {
  // Null while the PUSH_VAPID_* settings aren't set: the pass does nothing.
  send:
    | ((
        candidateId: CandidateId,
        subscription: LivePushSubscription,
        payload: PushPayload,
      ) => Promise<PushResult>)
    | null;
  isOn: (candidateId: CandidateId) => Promise<boolean>;
  live: (candidateId: CandidateId) => Promise<LivePushSubscription[]>;
  toNotify: (candidateId: CandidateId) => Promise<HandoffToNotify[]>;
  claim: (candidateId: CandidateId, handoffId: string) => Promise<ClaimResult>;
  // Fresh-job alerts (NS-199): the reader keeps quiet hours (never a held alert) and the window.
  freshToNotify: (candidateId: CandidateId) => Promise<FreshAlertToNotify[]>;
  claimFresh: (candidateId: CandidateId, jobId: string) => Promise<ClaimResult>;
  // A company writing back, and an application Northstar sent (NS-374 item 23): the readers keep
  // to answer kinds on Paul's applications and to Northstar's own submissions, within a day.
  repliesToNotify: (candidateId: CandidateId) => Promise<ReplyToNotify[]>;
  claimReply: (candidateId: CandidateId, replyId: string) => Promise<EventClaimResult>;
  claimApplicationDigest?: (
    id: CandidateId,
    ids: string[],
  ) => Promise<{ notificationId: string; requestId: string }[]>;
  claimEveningDigest?: (
    id: CandidateId,
  ) => Promise<{ notificationId: string; subject: PushSubject }[]>;
  appliedToNotify: (candidateId: CandidateId) => Promise<AppliedToNotify[]>;
  claimApplied: (candidateId: CandidateId, applicationId: string) => Promise<EventClaimResult>;
  // A company confirming an application (#794): the reader keeps to the inbox run's verified move
  // to confirmed or its proposal toward it, within a day, once per application.
  confirmedToNotify: (candidateId: CandidateId) => Promise<ConfirmedToNotify[]>;
  claimConfirmed: (candidateId: CandidateId, applicationId: string) => Promise<EventClaimResult>;
  // Things that need Paul (NS-374 item 23): the reader keeps to the kinds that wait for him, within
  // a day, and lists nothing within an hour of the last such push. The claims are all or nothing.
  attentionToNotify: (candidateId: CandidateId) => Promise<Array<{ eventId: string }>>;
  claimAttention: (
    candidateId: CandidateId,
    eventIds: string[],
  ) => Promise<Array<{ notificationId: string; eventId: string }>>;
  recordAttention: (
    candidateId: CandidateId,
    input: { covered: Array<{ notificationId: string; eventId: string }> } & PushCounts,
  ) => Promise<void>;
  // Requests waiting in the Queue (NS-204): the reader leaves out reveals, policy approvals and
  // anything Paul decided, withdrew or edited.
  approvalsToNotify: (candidateId: CandidateId) => Promise<ApprovalToNotify[]>;
  claimApproval: (candidateId: CandidateId, requestId: string) => Promise<ClaimResult>;
  // The overflow push's claims, all or nothing in one transaction: the requests still waiting.
  claimApprovals: (
    candidateId: CandidateId,
    requestIds: string[],
  ) => Promise<Array<{ notificationId: string; requestId: string }>>;
  // One push's outcome, for every claim it covered (one for a request's own push).
  recordApproval: (
    candidateId: CandidateId,
    input: {
      covered: Array<{ notificationId: string; requestId: string }>;
      overflow: boolean;
      quickItems?: boolean;
    } & PushCounts,
  ) => Promise<void>;
  // Quick items (NS-353): which of the listed requests are routine, from stored rows, and whether
  // today's one quick-items push already went out.
  routine: (candidateId: CandidateId, requestIds: string[]) => Promise<string[]>;
  quickItemsToday: (candidateId: CandidateId) => Promise<boolean>;
  // A routine read that threw, by error class: logged, and the pass pushes each one by one.
  onRoutineError: (errorClass: string) => void;
  removeGone: (candidateId: CandidateId, subscriptionId: string) => Promise<void>;
  record: (
    candidateId: CandidateId,
    input: { notificationId: string } & PushSubject & PushCounts,
  ) => Promise<void>;
  stale: (candidateId: CandidateId) => Promise<StaleClaim[]>;
  deadLetter: (
    candidateId: CandidateId,
    letter: { subject: string; reasonCode: string; key: string; attempts: number },
  ) => Promise<void>;
};

export type NotifyCounts = {
  notified: number;
  undelivered: number;
  unknown: number;
  // Why nothing was sent this pass, if so.
  idle: "off" | "switched_off" | "no_browsers" | null;
};

const HANDOFF_REASONS: ReadonlySet<string> = new Set(PUSH_HANDOFF_REASONS);
// A claim's key names what it was for (PUSH_ITEM_KEY_PATTERN in packages/db): the dead letter's
// subject is that entity, `apply_handoff:<id>`, `job:<id>`, `approval:<id>`, `application:<id>`,
// `mail_classification:<id>` or `apply_submission:<id>`. An attention claim names an event, not an entity Paul knows: its
// letter is on Paul's own aggregate, `candidate:<id>`, as the push itself was.
const STALE_SUBJECT: ReadonlyArray<readonly [RegExp, string]> = [
  [/^apply_handoff:([0-9a-f-]{36}):notify$/, "apply_handoff"],
  [/^job_fresh_alert:([0-9a-f-]{36}):notify$/, "job"],
  [/^approval_request:([0-9a-f-]{36}):notify$/, "approval"],
  [/^application_submitted:([0-9a-f-]{36}):notify$/, "application"],
  [/^mail_reply:([0-9a-f-]{36}):notify$/, "mail_classification"],
  [/^application_confirmed:([0-9a-f-]{36}):notify$/, "application"],
  // A live check's push (NS-602 item 1) is claimed under its submission's own id.
  [/^live_check:([0-9a-f-]{36}):notify$/, "apply_submission"],
];

const ATTENTION_KEY = /^attention_event:[0-9a-f-]{36}:notify$/;
function staleSubject(itemKey: string, candidateId: CandidateId): string | null {
  if (ATTENTION_KEY.test(itemKey)) return `candidate:${candidateId}`;
  for (const [pattern, prefix] of STALE_SUBJECT) {
    const id = pattern.exec(itemKey)?.[1];
    if (id) return `${prefix}:${id}`;
  }
  return null;
}

// A candidate id crosses Temporal as JSON: checked again here. Bad input never improves.
function candidate(raw: string): CandidateId {
  const parsed = CandidateId.safeParse(raw);
  if (!parsed.success)
    throw ApplicationFailure.nonRetryable("candidateId is not a uuid", "InvalidInput");
  return parsed.data;
}

// One item to push, after its claim: what to send, and how to record what it came to.
export type ClaimedItem = {
  // The claim the push's dead letter is keyed by (the first one, for an overflow push).
  notificationId: string;
  payload: PushPayload;
  record: (counts: PushCounts) => Promise<void>;
  // The dead letter's subject (`apply_handoff:<id>`, `job:<id>`, `approval:<id>` or, for an
  // overflow push, `candidate:<id>`).
  letterSubject: string;
};

// A handoff's or a fresh job's record: one claim, through recordPushResult.
const recordOne =
  (ports: NotifyPorts, candidateId: CandidateId, notificationId: string, subject: PushSubject) =>
  (counts: PushCounts) =>
    ports.record(candidateId, { notificationId, ...subject, ...counts });

// Pushes one claimed item to every browser, records it once, and reports a push no browser took.
// Answers "held" when every send was held back (the breaker opened, or the switch flipped between
// check and send), so the pass stops claiming.
async function pushClaimed(
  ports: NotifyPorts,
  send: NonNullable<NotifyPorts["send"]>,
  candidateId: CandidateId,
  subscriptions: LivePushSubscription[],
  item: ClaimedItem,
): Promise<"sent" | "undelivered" | "held"> {
  const result: PushCounts = { sent: 0, gone: 0, rejected: 0 };
  let heldBack = 0;
  for (const subscription of subscriptions) {
    try {
      const answer = await send(candidateId, subscription, item.payload);
      if (answer === "sent") result.sent++;
      else if (answer === "rejected") result.rejected++;
      else {
        result.gone++;
        // The push service says this browser's subscription is gone: stop pushing to it.
        await ports.removeGone(candidateId, subscription.id).catch(() => undefined);
      }
    } catch (error) {
      // A stored subscription the sender refuses counts as rejected; a held-back push or the
      // push service failing counts as not taken. Either way the claim stands: at most once.
      if (error instanceof PushRequestError) result.rejected++;
      else if (error instanceof PushHeldBack) heldBack++;
    }
  }
  const allHeld = heldBack === subscriptions.length;
  // A push no browser took is reported before its result is recorded: if the run dies in
  // between, the claim reads as stale (an outcome_unknown letter), never as silently finished.
  if (result.sent === 0) {
    await ports.deadLetter(candidateId, {
      subject: item.letterSubject,
      // Held back reads apart from a push no browser took.
      reasonCode: allHeld ? "push_paused" : "not_delivered",
      key: `push:${item.notificationId}:undelivered`,
      attempts: subscriptions.length,
    });
  }
  await item.record(result);
  if (result.sent > 0) return "sent";
  return allHeld ? "held" : "undelivered";
}

// One pass for one candidate. Counts only: ids stay out of Temporal's history.
export async function notifyPass(
  ports: NotifyPorts,
  candidateId: CandidateId,
): Promise<NotifyCounts> {
  const counts: NotifyCounts = { notified: 0, undelivered: 0, unknown: 0, idle: null };
  const send = ports.send;
  if (send === null) return { ...counts, idle: "off" };

  // Claims left without a result by a run that died: reported once each, never re-sent.
  for (const claim of await ports.stale(candidateId)) {
    const subject = staleSubject(claim.itemKey, candidateId);
    // A key of a kind this version doesn't know is never guessed into a subject.
    if (!subject) continue;
    await ports.deadLetter(candidateId, {
      subject,
      reasonCode: "outcome_unknown",
      key: `push:${claim.notificationId}:unknown`,
      attempts: 1,
    });
    counts.unknown++;
  }

  // Nothing is claimed while push is switched off or no browser listens: an item opened now is
  // still pushed once Paul turns it back on, rather than claimed and lost.
  if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
  const subscriptions = await ports.live(candidateId);
  if (subscriptions.length === 0) return { ...counts, idle: "no_browsers" };

  // Pushes one claimed item and counts it; false when the pass must stop (every send held back).
  const pushOne = async (item: ClaimedItem): Promise<boolean> => {
    const outcome = await pushClaimed(ports, send, candidateId, subscriptions, item);
    if (outcome === "sent") counts.notified++;
    else counts.undelivered++;
    // Every send held back: stop here, so one held-back item, not every open one, uses up its
    // push this pass. The rest wait for a pass the breaker allows.
    return outcome !== "held";
  };

  // Handoffs first: they hold an application until Paul acts.
  for (const handoff of await ports.toNotify(candidateId)) {
    // Only the reasons a handoff opens for have words (NS-383 slice 2: the challenges and every
    // other stop for Paul); anything else is never pushed.
    if (!HANDOFF_REASONS.has(handoff.reason)) continue;
    // Asked again before each claim: a switch Paul flips mid-pass stops the claiming at once.
    if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
    const claim = await ports.claim(candidateId, handoff.handoffId);
    if (claim.kind !== "claimed") continue;
    const go = await pushOne({
      notificationId: claim.notificationId,
      payload: {
        v: 1,
        kind: "handoff",
        id: handoff.handoffId,
        application: handoff.applicationId,
        ats: handoff.ats,
        reason: handoff.reason as PushHandoffReason,
      },
      record: recordOne(ports, candidateId, claim.notificationId, {
        handoffId: handoff.handoffId,
      }),
      letterSubject: `apply_handoff:${handoff.handoffId}`,
    });
    if (!go) return counts;
  }

  // Then requests waiting in the Queue (NS-204): a few alone, the rest in one overflow push.
  const approvals = await pushApprovals(ports, candidateId, pushOne);
  if (approvals !== "done")
    return approvals === "switched_off" ? { ...counts, idle: "switched_off" } : counts;

  // Then a company writing back (NS-374 item 23): an interview, an assessment or any answer.
  for (const reply of await ports.repliesToNotify(candidateId)) {
    if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
    const claim = await ports.claimReply(candidateId, reply.replyId);
    if (claim.kind !== "claimed") continue;
    const go = await pushOne({
      notificationId: claim.notificationId,
      payload: { v: 1, kind: "reply", id: reply.replyId, about: reply.about },
      record: recordOne(ports, candidateId, claim.notificationId, { replyId: reply.replyId }),
      letterSubject: `mail_classification:${reply.replyId}`,
    });
    if (!go) return counts;
  }

  if (ports.claimEveningDigest) {
    if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
    const batch = await ports.claimEveningDigest(candidateId);
    const first = batch[0];
    if (first) {
      const sent = batch.filter((e) => "appliedApplicationId" in e.subject).length;
      const go = await pushOne({
        notificationId: first.notificationId,
        payload: { v: 1, kind: "application_summary", sent, confirmed: batch.length - sent },
        record: async (counts) => {
          for (const claim of batch)
            await recordOne(ports, candidateId, claim.notificationId, claim.subject)(counts);
        },
        letterSubject: `candidate:${candidateId}`,
      });
      if (!go) return counts;
    }
  } else {
    // Then an application Northstar sent (NS-374 item 23): news, never a request.
    for (const applied of await ports.appliedToNotify(candidateId)) {
      if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
      const claim = await ports.claimApplied(candidateId, applied.applicationId);
      if (claim.kind !== "claimed") continue;
      const go = await pushOne({
        notificationId: claim.notificationId,
        payload: { v: 1, kind: "applied", id: applied.applicationId },
        record: recordOne(ports, candidateId, claim.notificationId, {
          appliedApplicationId: applied.applicationId,
        }),
        letterSubject: `application:${applied.applicationId}`,
      });
      if (!go) return counts;
    }

    // Then a company confirming an application (#794): checked when the company's own domain
    // vouched for the email (it opens the application), else an email that may confirm it (the
    // Inbox). One push per application, ever.
    for (const confirmed of await ports.confirmedToNotify(candidateId)) {
      if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
      const claim = await ports.claimConfirmed(candidateId, confirmed.applicationId);
      if (claim.kind !== "claimed") continue;
      const go = await pushOne({
        notificationId: claim.notificationId,
        payload: {
          v: 1,
          kind: "confirmed",
          id: confirmed.applicationId,
          checked: confirmed.checked,
        },
        record: recordOne(ports, candidateId, claim.notificationId, {
          confirmedApplicationId: confirmed.applicationId,
        }),
        letterSubject: `application:${confirmed.applicationId}`,
      });
      if (!go) return counts;
    }
  }
  // Then fresh-job alerts (NS-199): only alerts the alert pass sent (never a held one), from the
  // last hour, so quiet hours stay exactly what that pass decided.
  for (const alert of await ports.freshToNotify(candidateId)) {
    if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
    const claim = await ports.claimFresh(candidateId, alert.jobId);
    if (claim.kind !== "claimed") continue;
    const go = await pushOne({
      notificationId: claim.notificationId,
      payload: { v: 1, kind: "fresh_job", id: alert.jobId, age: alert.age, fit: alert.fit },
      record: recordOne(ports, candidateId, claim.notificationId, { jobId: alert.jobId }),
      letterSubject: `job:${alert.jobId}`,
    });
    if (!go) return counts;
  }

  // Last, things that need Paul (NS-374 item 23): stuck work, an email to decide, a package stopped
  // for him, a broken Google sign-in. All of them in one push, at most once an hour, so a bad hour
  // is one notification. It opens Status and names nothing.
  const attention = await ports.attentionToNotify(candidateId);
  if (attention.length > 0) {
    if (!(await ports.isOn(candidateId))) return { ...counts, idle: "switched_off" };
    const covered = await ports.claimAttention(
      candidateId,
      attention.map((a) => a.eventId),
    );
    const [first] = covered;
    if (first) {
      await pushOne({
        notificationId: first.notificationId,
        payload: { v: 1, kind: "attention", count: covered.length },
        record: (c) => ports.recordAttention(candidateId, { covered, ...c }),
        letterSubject: `candidate:${candidateId}`,
      });
    }
  }
  return counts;
}

export function createNotifyActivities(ports: NotifyPorts) {
  return {
    // A failure is thrown for the retry policy: a repeated pass reads and claims again, and the
    // claims keep it from sending anything twice.
    // Only the error's class reaches Temporal's history (NS-536); retries are unchanged.
    notifyHandoffs: scrubbed(
      async (args: { candidateId: string }): Promise<NotifyCounts> =>
        notifyPass(ports, candidate(args.candidateId)),
    ),
    // Records a pass that failed all its attempts. `key` names the workflow run, so every failing
    // pass of one run stores one letter, not one a minute.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordNotifyFailure: scrubbed(
      async (args: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        await ports.deadLetter(candidateId, {
          subject: `candidate:${candidateId}`,
          reasonCode: "notify_failed",
          key: args.key,
          attempts: NOTIFY_ATTEMPTS,
        });
      },
    ),
  };
}

export type NotifyActivities = ReturnType<typeof createNotifyActivities>;
