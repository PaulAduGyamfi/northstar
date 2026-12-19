import { z } from "zod";

// Specific non-failure blockers that stop an application from auto-submitting (either already
// approved and held by a setting, switch, limit, or cooldown; or waiting for Paul's OK because a
// safety rule or auto-send rule didn't pass). Fixed codes only, plain everyday words.

export const AutoSubmitBlocker = z.object({
  stage: z.enum(["approved_waiting", "needs_approval"]),
  reasons: z.array(z.string()),
  retryAt: z.string().nullable().optional(),
});
export type AutoSubmitBlockerView = z.infer<typeof AutoSubmitBlocker>;

// The database assigns retryAt to the approval deadline before considering other
// holds. A pacing or cooldown time on its own is never an undo deadline.
const deadline = z.iso.datetime({ offset: true });
export function undoDeadline(blocker: AutoSubmitBlockerView | undefined): string | null {
  if (blocker?.stage !== "approved_waiting" || !blocker.reasons.includes("undo_window_open"))
    return null;
  return deadline.safeParse(blocker.retryAt).data ?? null;
}

// The timer sits beside the status. Keep all other holds and their actions, but
// never describe the same timestamp as a retry or a promise to submit.
export function remainingBlocker(blocker: AutoSubmitBlockerView | undefined) {
  if (!blocker?.reasons.includes("undo_window_open")) return blocker;
  if (!undoDeadline(blocker)) return { ...blocker, retryAt: null };
  const reasons = blocker.reasons.filter((reason) => reason !== "undo_window_open");
  return reasons.length ? { ...blocker, reasons, retryAt: null } : undefined;
}

export type BlockerLink = { href: string; label: string };
export type BlockerLine = { code: string; text: string; link?: BlockerLink };

const LINKS = {
  resumeSending: { href: "/health#pause-or-resume", label: "Resume sending on Status" },
  resumeOnStatus: { href: "/health#pause-or-resume", label: "Resume it on Status" },
  turnOnOnStatus: { href: "/health#pause-or-resume", label: "Turn it on in Status" },
  turnOnSending: { href: "/settings/features", label: "Turn on sending" },
  checkStatus: { href: "/health", label: "Check Status" },
  sendForMe: { href: "/settings/send-for-me", label: "Check Send applications for me" },
} as const satisfies Record<string, BlockerLink>;

// Every code matches AUTO_SUBMIT_BLOCKER_CODES in packages/db/src/auto-submit-blocker-read.ts
// (checked by auto-submit-blockers.test.ts).
const BLOCKER_WORDS: Record<string, { text: string; link?: BlockerLink }> = {
  // Approved, waiting to send:
  undo_window_open: { text: "We can’t tell how much time is left to undo." },
  posting_closed: { text: "This job posting closed, so Northstar won't send it." },
  sending_paused: {
    text: "Sending applications is paused.",
    link: LINKS.resumeSending,
  },
  sending_off: {
    text: "Send applications you approved is turned off.",
    link: LINKS.turnOnSending,
  },
  browser_not_ready: {
    text: "Northstar's browser isn't ready to send yet.",
    link: LINKS.checkStatus,
  },
  site_paused: {
    text: "Sending to this job site is paused.",
    link: LINKS.resumeOnStatus,
  },
  account_create_paused: {
    text: "Making job site accounts is paused.",
    link: LINKS.resumeOnStatus,
  },
  site_cooling_down: {
    text: "This job site had recent errors, so Northstar is waiting.",
    link: LINKS.checkStatus,
  },
  daily_cap_reached: { text: "Today's sending limit is full." },
  site_busy: { text: "Another application is going to this job site right now." },
  pacing_wait: { text: "Waiting a short gap before sending to this site again." },
  approved_queued: {
    text: "Approved. Northstar hasn’t started sending yet.",
    link: LINKS.checkStatus,
  },
  // Waiting for manual OK (why auto-send did not send it):
  account_step: { text: "It makes or signs in to an account on this site." },
  oracle_signature: { text: "It signs the company's statement with your name." },
  sent_back_before: { text: "You sent this back after a stop, so it waits for you." },
  declined_before: { text: "You turned down or undid this job before." },
  by_hand_offered: { text: "You were offered to apply yourself earlier." },
  edited_by_you: { text: "You edited this application." },
  reworded_resume: { text: "Claude reworded your resume for this job." },
  cover_letter: { text: "It sends a cover letter." },
  extra_files: { text: "It sends extra files you added." },
  profile_send_paused: {
    text: "Auto-send for profile-only forms is paused.",
    link: LINKS.resumeOnStatus,
  },
  site_not_admitted: {
    text: "Sending by itself isn't turned on for this job site.",
    link: LINKS.turnOnOnStatus,
  },
  site_daily_limit: {
    text: "Today's limit for sending by itself on this job site was reached.",
  },
  auto_send_off: {
    text: "Your own auto-send rule is off.",
    link: LINKS.sendForMe,
  },
  new_site: { text: "This job site has answers beyond your saved profile." },
  new_form: { text: "Northstar hasn't sent to this form before." },
  new_answers: { text: "It has new written answers for you to check." },
  low_fit: {
    text: "Its match score is below your auto-send rule.",
    link: LINKS.sendForMe,
  },
  answer_too_long: {
    text: "A written answer is longer than your auto-send rule allows.",
    link: LINKS.sendForMe,
  },
  auto_daily_limit: { text: "Today's auto-send limit was reached." },
  facts_missing: { text: "Northstar couldn't check every auto-send rule for this form." },
};

export const BLOCKER_CODES: readonly string[] = Object.keys(BLOCKER_WORDS);

// Temporary holds that clear on their own without Paul changing a switch or setting.
const TEMPORARY_HOLDS = new Set([
  "undo_window_open",
  "site_busy",
  "pacing_wait",
  "approved_queued",
]);

export function isTemporaryHold(blocker: AutoSubmitBlockerView | undefined): boolean {
  return (
    blocker !== undefined &&
    blocker.stage === "approved_waiting" &&
    blocker.reasons.length > 0 &&
    blocker.reasons.every((r) => TEMPORARY_HOLDS.has(r))
  );
}

export function blockerHeading(blocker: AutoSubmitBlockerView): string {
  return blocker.stage === "approved_waiting"
    ? "Approved, waiting to send"
    : "Why this didn't send on its own";
}

export function blockerLines(blocker: AutoSubmitBlockerView): BlockerLine[] {
  const lines: BlockerLine[] = [];
  for (const code of blocker.reasons) {
    if (!Object.hasOwn(BLOCKER_WORDS, code)) continue;
    const entry = BLOCKER_WORDS[code];
    if (entry) lines.push({ code, text: entry.text, ...(entry.link ? { link: entry.link } : {}) });
  }
  if (lines.length === 0) {
    lines.push({
      code: "unknown",
      text:
        blocker.stage === "approved_waiting"
          ? "Approved and waiting to send."
          : "Waiting for your OK in Review.",
    });
  }
  return lines;
}

export function blockerLinks(blocker: AutoSubmitBlockerView): BlockerLink[] {
  const seen = new Set<string>();
  const links: BlockerLink[] = [];
  for (const line of blockerLines(blocker)) {
    if (!line.link || seen.has(line.link.href)) continue;
    seen.add(line.link.href);
    links.push(line.link);
  }
  return links;
}

export function blockerSummary(blocker: AutoSubmitBlockerView): string {
  const [first] = blockerLines(blocker);
  return first ? first.text : "";
}

// Relative wait words for a retry time, calculated against a client or request clock so raw
// ISO timestamps never reach the screen.
export function retryInWords(
  retryAt: string | null | undefined,
  nowMs: number | null,
): string | null {
  if (!retryAt || nowMs === null) return null;
  const target = Date.parse(retryAt);
  if (Number.isNaN(target)) return null;
  const diffMs = target - nowMs;
  if (diffMs <= 0) return "Ready to try again now.";
  const mins = Math.ceil(diffMs / 60_000);
  if (mins <= 1) return "Tries again in about a minute.";
  if (mins < 60) return `Tries again in about ${mins} minutes.`;
  const hours = Math.round(mins / 60);
  return hours === 1 ? "Tries again in about an hour." : `Tries again in about ${hours} hours.`;
}
