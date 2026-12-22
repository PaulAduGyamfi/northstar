import type { EventClaimResult, LivePushSubscription, PushCounts } from "@northstar/db";
import type { CandidateId, PushLiveCheck, PushPayload } from "@northstar/domain";
import type { PushResult } from "@northstar/gateways";
import { trace } from "@opentelemetry/api";

// The push for a check the browser is showing Paul right now (NS-602 item 1, ADR-0032). The live
// window is two minutes (ADR-0003's live check), and the notifier's next pass may be a minute
// away, so this goes out the moment the gateway offers the check, from the submission's own
// activity. Same rules as the notifier: nothing while push is off or no browser listens, the claim
// before any send (once per submission, ever), and the result recorded once. A claim left with no
// result (the worker died between) is the notifier's stale-claim letter, never a second push.
// The payload is the application's id and the check's kind: never the site, a puzzle or a code.

export type LiveCheckPushPorts = {
  isOn: (candidateId: CandidateId) => Promise<boolean>;
  live: (candidateId: CandidateId) => Promise<LivePushSubscription[]>;
  claim: (candidateId: CandidateId, applicationId: string) => Promise<EventClaimResult>;
  send: (
    candidateId: CandidateId,
    subscription: LivePushSubscription,
    payload: PushPayload,
  ) => Promise<PushResult>;
  removeGone: (candidateId: CandidateId, subscriptionId: string) => Promise<void>;
  record: (
    candidateId: CandidateId,
    input: { notificationId: string; liveCheckApplicationId: string } & PushCounts,
  ) => Promise<void>;
};

// What one call came to, a code only (the span's attribute).
export type LiveCheckPushOutcome =
  | "sent"
  | "undelivered"
  | "off"
  | "no_browsers"
  | "already_claimed"
  | "not_found"
  | "failed";

const tracer = trace.getTracer("@northstar/worker");

export async function pushLiveCheck(
  ports: LiveCheckPushPorts,
  candidateId: CandidateId,
  applicationId: string,
  check: PushLiveCheck,
): Promise<LiveCheckPushOutcome> {
  return tracer.startActiveSpan("push.live_check", async (span) => {
    span.setAttribute("northstar.push.check", check);
    let outcome: LiveCheckPushOutcome;
    try {
      outcome = await pushOnce(ports, candidateId, applicationId, check);
    } catch (error) {
      // Never thrown into the check: the card and the notifier's pass still reach Paul. The
      // error's class only; a database error's message can quote its parameters.
      span.setAttribute("northstar.push.error", error instanceof Error ? error.name : "unknown");
      outcome = "failed";
    }
    span.setAttribute("northstar.push.outcome", outcome);
    span.end();
    return outcome;
  });
}

async function pushOnce(
  ports: LiveCheckPushPorts,
  candidateId: CandidateId,
  applicationId: string,
  check: PushLiveCheck,
): Promise<LiveCheckPushOutcome> {
  // Asked before the claim, as the notifier does, so a paused push or no browser claims nothing.
  if (!(await ports.isOn(candidateId))) return "off";
  const subscriptions = await ports.live(candidateId);
  if (subscriptions.length === 0) return "no_browsers";
  const claimed = await ports.claim(candidateId, applicationId);
  if (claimed.kind !== "claimed") return claimed.kind;
  const payload: PushPayload = { v: 1, kind: "live_check", id: applicationId, check };
  const counts: PushCounts = { sent: 0, gone: 0, rejected: 0 };
  for (const subscription of subscriptions) {
    try {
      const answer = await ports.send(candidateId, subscription, payload);
      if (answer === "sent") counts.sent++;
      else if (answer === "rejected") counts.rejected++;
      else {
        counts.gone++;
        // The push service says this browser's subscription is gone: stop pushing to it.
        await ports.removeGone(candidateId, subscription.id).catch(() => undefined);
      }
    } catch {
      // Held back (the switch or breaker) or the push service failing: not taken. The claim
      // stands either way: at most once.
    }
  }
  await ports.record(candidateId, {
    notificationId: claimed.notificationId,
    liveCheckApplicationId: applicationId,
    ...counts,
  });
  return counts.sent > 0 ? "sent" : "undelivered";
}
