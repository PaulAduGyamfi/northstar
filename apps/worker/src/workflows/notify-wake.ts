import { defineSignal } from "@temporalio/workflow";
import type { SubmissionResult } from "./types.js";

// Waking the handoff notifier (NS-602): a submission that stopped at a check only Paul can pass
// signals the notifier so its next pass runs now, not after its interval. The wake only moves the
// pass earlier: the claim in the database still pushes each handoff at most once.

// The notifier's one workflow id (started by `ensureHandoffNotifier`, client.ts).
export const NOTIFY_WORKFLOW_ID = "handoff-push-notifier";

// Tells the notifier to run its next pass now.
export const notifyWakeSignal = defineSignal("notifyWake");

// Versioning: runs started before these lines replay as they did.
export const NOTIFY_WAKE_PATCH = "ns-602-notify-wake";
export const SUBMISSION_WAKE_PATCH = "ns-602-submission-wakes-notifier";

// The stops a person must pass on the site: CHALLENGE_REASONS in packages/db.
const WAKE_REASONS: ReadonlySet<string> = new Set(["captcha", "mfa", "login", "account"]);

// Whether a submission's ending should wake the notifier: a stop for a person's check only.
export function wakesNotifier(result: SubmissionResult): boolean {
  return result.kind === "needs_human" && result.reason !== null && WAKE_REASONS.has(result.reason);
}
