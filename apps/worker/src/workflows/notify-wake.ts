import { defineSignal } from "@temporalio/workflow";
import type { SubmissionResult } from "./types.js";

// Waking the handoff notifier (NS-602): a submission that stopped for Paul (a check only he can
// pass, or since slice 2 any stop that opens a card) signals the notifier so its next pass runs now,
// not after its interval. The wake only moves the
// pass earlier: the claim in the database still pushes each handoff at most once.

// The notifier's one workflow id (started by `ensureHandoffNotifier`, client.ts).
export const NOTIFY_WORKFLOW_ID = "handoff-push-notifier";

// Tells the notifier to run its next pass now.
export const notifyWakeSignal = defineSignal("notifyWake");

// Versioning: runs started before these lines replay as they did.
export const NOTIFY_WAKE_PATCH = "ns-602-notify-wake";
export const SUBMISSION_WAKE_PATCH = "ns-602-submission-wakes-notifier";

// The stops that open a card for Paul: HANDOFF_REASONS in packages/db (a plain copy, since workflow
// code can't import the database package). Not `status_conflict`: it tried nothing and opens no card.
// Slice 2 widened this from the checks alone. A run that ended at another stop under the narrower
// list never asked `patched`, so on replay `patched` answers false and it sends nothing.
export const WAKE_REASONS: ReadonlySet<string> = new Set([
  "captcha",
  "mfa",
  "login",
  "account",
  "unmapped_required",
  "form_changed",
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
]);

// Whether a submission's ending should wake the notifier: any stop that opens a card for Paul.
export function wakesNotifier(result: SubmissionResult): boolean {
  return result.kind === "needs_human" && result.reason !== null && WAKE_REASONS.has(result.reason);
}
