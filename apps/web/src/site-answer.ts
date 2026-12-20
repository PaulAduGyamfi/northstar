// What the job site answered after an unclear send (NS-562, ADR-0094), in fixed words. The API
// sends only a code; the words live here. Every showing says it isn't proof (item 3) and says
// what Northstar saw, never what didn't happen (item 4). An unknown code reads as unreadable.

export const SITE_ANSWER_HEADING = "What the job site answered";

export const NOT_PROOF = "This isn't proof. Look for a receipt or email before you apply again.";

export const UNREADABLE_ANSWER = "The job site's answer couldn't be read.";

const DIDNT_SEE = "Northstar didn't see the form go out.";

export const SITE_ANSWER_WORDS: Record<string, string> = {
  lever_receipt_address:
    "The form went out, and the job site then showed its thank-you page address.",
  lever_other_address: "The form went out, and the job site then moved to another page.",
  lever_form_again: "The form went out, and the job site answered by showing the form again.",
  lever_no_answer_yet:
    "The form went out, but the job site hadn't answered when Northstar stopped waiting.",
  lever_sent_unread: "The form went out, but the job site's answer couldn't be read.",
  lever_guard_refused: `${DIDNT_SEE} Northstar stopped the page from sending it somewhere else.`,
  lever_check_answered: `${DIDNT_SEE} The site's own check answered, but the form stayed.`,
  lever_check_unanswered: `${DIDNT_SEE} The site's own check was asked and didn't answer.`,
  lever_check_never_asked: `${DIDNT_SEE} The site's own check was never asked.`,
  lever_not_sent_unread: DIDNT_SEE,
  ashby_refused: "The job site said it wouldn't take the application.",
  ashby_error: "The job site answered with an error.",
  ashby_form_returned: "The job site sent the form back.",
  ashby_success_reported: "The job site said the application went through.",
  ashby_no_application_seen: "Northstar didn't see the application go out.",
  ashby_no_answer_seen: "Northstar saw no answer from the job site.",
  ashby_unread: UNREADABLE_ANSWER,
  unreadable: UNREADABLE_ANSWER,
};

// The lines for a stop's code: its words, then the not-proof line. Nothing when it has no code.
export function siteAnswerLines(code: string | undefined): string[] {
  if (code === undefined) return [];
  const words = Object.hasOwn(SITE_ANSWER_WORDS, code) ? SITE_ANSWER_WORDS[code] : undefined;
  return [words ?? UNREADABLE_ANSWER, NOT_PROOF];
}
