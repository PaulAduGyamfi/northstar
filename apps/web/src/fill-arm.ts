import { z } from "zod";

// "Fill with the extension" (NS-522, ADR-0080 option 1): Paul's click arms one application for
// 10 minutes, and the extension then fills it with one click on the job's page. The pasted code
// stays as the fallback. Plain code: the answers' shapes and their words.

// What POST /applications/fill-arm answers.
export const ArmBody = z.object({ applicationId: z.uuid(), expiresAt: z.string() });

// What GET /applications/fill-arm answers: the button's state.
export const ArmState = z.object({
  state: z.enum(["armed", "used", "expired", "none"]),
  at: z.string().optional(),
});
export type ArmStateView = z.infer<typeof ArmState>;

// After "Fill it and open the site" (NS-602): the page opened in a new tab and the extension is
// ready for 10 minutes. Paul answers any check himself.
// The browser may block a tab opened after the arm's answer, and `noopener` hides whether it did,
// so the words hold either way (NS-602 review).
export const FILL_OPEN_READY =
  "Ready to fill. If no new tab opened, use Open the site. On the job's page, click Northstar in your browser, then press Fill this application. Any check on the page is yours to answer.";

// Status's pause switch for one-click filling, where Paul turns it on or off.
export const PAUSE_HREF = "/health#pause-or-resume";

export const ARM_WORDS = {
  button: "Fill with the extension",
  // `left` is the countdown ("9:58").
  ready: (left: string) =>
    `Ready for ${left} more. Open the job's page, click Northstar in your browser, then press Fill this application.`,
  // `time` is the browser's own clock time for when it was used ("3:42 PM"), or null.
  used: (time: string | null) =>
    time
      ? `The extension filled it at ${time}. If that wasn't you, pause one-click filling.`
      : "The extension filled it. If that wasn't you, pause one-click filling.",
  expired: "That ran out. Press Fill with the extension again.",
  off: "One-click filling is off. Turn it on in Status, or use a one-time code.",
  pauseLink: "Pause or turn on one-click filling",
  codeInstead: "Use a one-time code instead",
};

// The arm endpoint's refusals in plain words (apps/api/src/fill-match.ts, with the grant reads'
// own codes from prefill.ts and by-hand-fill.ts).
const ARM_REFUSALS: Record<string, string> = {
  one_click_off: ARM_WORDS.off,
  not_found: "Northstar doesn't know that item.",
  closed: "That item is already done.",
  no_package: "There are no approved answers to fill in for this application.",
  not_approved: "The approval behind this application is no longer live, so it can't be filled.",
  changed: "The application changed after you approved it, so it can't be filled in.",
  may_have_gone: "This one may already be sent. Check the site or your email first.",
  account_step: "Finish the account on the site first. There is nothing to fill yet.",
  not_by_hand: "This application isn't waiting for you to apply on the job site.",
};

export function armMessage(status: number, error: string | null): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return (error !== null && ARM_REFUSALS[error]) || "Couldn't get it ready. Try again.";
}

// When an arm was used, as a clock time in the browser's own zone ("3:42 PM"), or null.
export function usedTime(at: string | undefined): string | null {
  if (at === undefined) return null;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  return when.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

// Whether a refusal means the switch is off, so the page offers the way to turn it on.
export const isOff = (error: string | null): boolean => error === "one_click_off";
