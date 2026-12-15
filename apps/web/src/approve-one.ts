import type { QueueItem } from "./approvals";
import { whoFor } from "./approvals";

// The approve page an application's notification opens (NS-325, ADR-0041 as Paul accepted it):
// its words, kept here so the plain-words and readability tests read them. The page never acts
// on load: Paul presses a button naming the job.

// The one request the page names, or null when it isn't waiting as an application any more.
export function waitingApplication(
  items: readonly QueueItem[],
  requestId: string,
): QueueItem | null {
  return items.find((i) => i.requestId === requestId && i.kind === "application_package") ?? null;
}

// The button names the job, so the press shows which application Paul means.
export function approveButtonLabel(item: Pick<QueueItem, "jobTitle" | "company">): string {
  const who = whoFor(item);
  return who === null ? "Approve this application" : `Approve ${who}`;
}

export const SIGNED_OUT_TITLE = "Sign in to approve this application";
export const SIGNED_OUT_LINE =
  "Use your passkey to sign in. Then you'll see the job before anything is sent.";
export const NOT_WAITING =
  "This application isn't waiting for your OK any more. It may already be decided.";
export function approvalStatus(secondsRemaining: number): string {
  return secondsRemaining > 0
    ? "Approved. You can still undo this."
    : "Approved. The undo time has ended. Check Applications for the latest status.";
}
export const UNDONE_LINE = "Undone. It's back in Review, waiting for you.";

// What an approve's refusal means, in words (the API's codes for POST /approvals/approve).
export function approveErrorWords(status: number, code: unknown): string {
  if (status === 401) return "You've been signed out. Sign in again, then approve.";
  if (code === "already_decided") return "This application was already decided.";
  if (code === "not_pending") return NOT_WAITING;
  if (code === "missing_package")
    return "This application can't be shown, so it can't be approved here.";
  // Some applications are approved only in Review: one for a job site's own form (the card
  // names the site), or one with an answer no one has read (NS-365: the card shows the answers).
  if (code === "approve_in_queue")
    return "Approve this one in Review. There you can see where it goes and read its answers first.";
  return "That didn't go through. Nothing was approved. Try again.";
}
