import {
  acquireCall,
  claimApplicationDigest,
  claimAppliedNotification,
  claimApprovalNotification,
  claimApprovalNotifications,
  claimAttentionNotifications,
  claimConfirmedNotification,
  claimEveningDigest,
  claimFreshJobNotification,
  claimHandoffNotification,
  claimLiveCheckNotification,
  claimReplyNotification,
  type Db,
  isSubsystemOn,
  quickItemsPushedToday,
  readAppliedToNotify,
  readApprovalsToNotify,
  readAttentionToNotify,
  readConfirmedToNotify,
  readFreshAlertsToNotify,
  readHandoffsToNotify,
  readLivePushSubscriptions,
  readRepliesToNotify,
  readStalePushClaims,
  recordApprovalPushResult,
  recordAttentionPushResult,
  recordCallOutcome,
  recordDeadLetter,
  recordPushResult,
  removePushSubscription,
  routineRequests,
} from "@northstar/db";
import { type CandidateId, DEFAULT_RECEIPT_CONFIRM_MINUTES } from "@northstar/domain";
import { createPushSender, PUSH_SUBSYSTEM, type VapidConfig } from "@northstar/gateways";
import { ApplicationFailure } from "@temporalio/common";
import type { NotifyPorts } from "./activities/notify.js";
import type { LiveCheckPushPorts } from "./live-check-push.js";

// The notifier's ports bound to the database and the push sender (NS-193 slice 3; fresh-job
// alerts since NS-199 item 1 slice 2; requests waiting in the Queue since NS-204 slice 2). The sender is built per push with the candidate's own
// stored switch and breaker (ADR-0007), so a flip on /health takes effect on the next push. No VAPID settings: no sender, and the pass does
// nothing.

// The push sender for one candidate, with that candidate's own stored switch and breaker.
function pushSender(db: Db, vapid: VapidConfig, candidateId: CandidateId) {
  return createPushSender({
    vapid,
    guard: {
      isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
      acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
      report: async (dependency, outcome, probeToken) => {
        await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
      },
    },
  });
}

// The live check's push (NS-602 item 1), bound to the same database rows, switch, breaker and
// sender as the notifier. Null without VAPID settings: then no check pushes anything.
export function dbLiveCheckPushPorts(db: Db, vapid: VapidConfig | null): LiveCheckPushPorts | null {
  if (vapid === null) return null;
  return {
    isOn: (candidateId) => isSubsystemOn(db, candidateId, PUSH_SUBSYSTEM),
    live: (candidateId) => readLivePushSubscriptions(db, candidateId),
    claim: (candidateId, applicationId) =>
      claimLiveCheckNotification(db, candidateId, applicationId),
    // The sender opens its own `push.send` span: the host, status and result only.
    send: (candidateId, subscription, payload) =>
      pushSender(db, vapid, candidateId).send(subscription, payload),
    removeGone: async (candidateId, subscriptionId) => {
      await removePushSubscription(db, candidateId, { subscriptionId }, "gone");
    },
    record: async (candidateId, input) => {
      await recordPushResult(db, { candidateId, ...input });
    },
  };
}

export function dbNotifyPorts(
  db: Db,
  vapid: VapidConfig | null,
  digestZone?: string,
  // NS-604 (ADR-0102): the mail-receipt grace window, so a pressed may-have-gone stop's push is
  // held back until T+N after its latest press. The default keeps callers that pass none safe.
  graceMinutes: number = DEFAULT_RECEIPT_CONFIRM_MINUTES,
): NotifyPorts {
  const senderFor = (candidateId: CandidateId) =>
    vapid === null ? null : pushSender(db, vapid, candidateId);
  return {
    send:
      vapid === null
        ? null
        : async (candidateId, subscription, payload) => {
            const sender = senderFor(candidateId);
            if (sender === null) throw new Error("push is off");
            // The sender opens its own `push.send` span: the host, status and result only.
            return sender.send(subscription, payload);
          },
    isOn: (candidateId) => isSubsystemOn(db, candidateId, PUSH_SUBSYSTEM),
    live: (candidateId) => readLivePushSubscriptions(db, candidateId),
    toNotify: (candidateId) => readHandoffsToNotify(db, candidateId, graceMinutes),
    claim: (candidateId, handoffId) =>
      claimHandoffNotification(db, candidateId, handoffId, graceMinutes),
    freshToNotify: (candidateId) => readFreshAlertsToNotify(db, candidateId),
    claimFresh: (candidateId, jobId) => claimFreshJobNotification(db, candidateId, jobId),
    repliesToNotify: (candidateId) => readRepliesToNotify(db, candidateId),
    claimReply: (candidateId, replyId) => claimReplyNotification(db, candidateId, replyId),
    appliedToNotify: (candidateId) => readAppliedToNotify(db, candidateId),
    claimApplied: (candidateId, applicationId) =>
      claimAppliedNotification(db, candidateId, applicationId),
    confirmedToNotify: (candidateId) => readConfirmedToNotify(db, candidateId),
    claimConfirmed: (candidateId, applicationId) =>
      claimConfirmedNotification(db, candidateId, applicationId),
    // A supplied schedule selects batched delivery. Unscheduled callers retain immediate delivery.
    ...(digestZone
      ? {
          claimApplicationDigest: (id, ids) => claimApplicationDigest(db, id, ids),
          claimEveningDigest: (id) => claimEveningDigest(db, id, digestZone),
        }
      : {}),
    approvalsToNotify: (candidateId) => readApprovalsToNotify(db, candidateId),
    claimApproval: (candidateId, requestId) =>
      claimApprovalNotification(db, candidateId, requestId),
    claimApprovals: (candidateId, requestIds) =>
      claimApprovalNotifications(db, candidateId, requestIds),
    attentionToNotify: (candidateId) => readAttentionToNotify(db, candidateId, Boolean(digestZone)),
    claimAttention: (candidateId, eventIds) =>
      claimAttentionNotifications(db, candidateId, eventIds, Boolean(digestZone)),
    recordAttention: async (candidateId, input) => {
      await recordAttentionPushResult(db, { candidateId, ...input });
    },
    recordApproval: async (candidateId, input) => {
      await recordApprovalPushResult(db, { candidateId, ...input });
    },
    routine: (candidateId, requestIds) => routineRequests(db, candidateId, requestIds),
    quickItemsToday: (candidateId) => quickItemsPushedToday(db, candidateId),
    onRoutineError: (errorClass) =>
      console.error(JSON.stringify({ level: "warn", msg: "routine read failed", errorClass })),
    removeGone: async (candidateId, subscriptionId) => {
      await removePushSubscription(db, candidateId, { subscriptionId }, "gone");
    },
    record: async (candidateId, input) => {
      await recordPushResult(db, { candidateId, ...input });
    },
    stale: (candidateId) => readStalePushClaims(db, candidateId),
    deadLetter: async (candidateId, letter) => {
      const result = await recordDeadLetter(db, {
        candidateId,
        kind: "push.notify",
        subject: letter.subject,
        reasonCode: letter.reasonCode,
        attempts: letter.attempts,
        idempotencyKey: letter.key,
      });
      // A malformed letter is a bug in this code, not a passing fault: don't retry it.
      if (!result.ok) {
        throw ApplicationFailure.nonRetryable(
          `invalid dead letter: ${result.error.field}`,
          "InvalidInput",
        );
      }
    },
  };
}
