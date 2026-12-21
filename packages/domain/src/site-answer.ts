// The job site's answer after an unclear send, as one fixed code (NS-562, ADR-0094). The general
// filler's driver picks the code from what it watched after the press; the stop event keeps it;
// the application's page turns it into fixed words, always marked as not proof. It decides
// nothing: the verdict (ADR-0088), the handoff, Status and retries never read it. Codes only:
// never a URL, status, header, body or page text. Plain code, no I/O.

export const SITE_ANSWERS = [
  // Hosted Lever, the form's one POST went out, and the page then...
  "lever_receipt_address", // ...ended on Lever's receipt address
  "lever_other_address", // ...ended on another address
  "lever_form_again", // ...showed the form again as Lever's answer
  "lever_no_answer_yet", // ...hadn't answered when Northstar stopped waiting
  "lever_sent_unread", // ...couldn't be read
  // Hosted Lever, Northstar didn't see the form go out, and...
  "lever_guard_refused", // ...Northstar's own guard refused the page's send
  "lever_check_answered", // ...Lever's own check answered
  "lever_check_unanswered", // ...Lever's own check was asked and didn't answer
  "lever_check_never_asked", // ...Lever's own check was never asked
  "lever_not_sent_unread", // ...nothing more could be read
  // Ashby's answer to the application request.
  "ashby_refused",
  "ashby_error",
  "ashby_form_returned",
  "ashby_success_reported",
  "ashby_no_application_seen", // no application request seen going out
  "ashby_no_answer_seen",
  "ashby_unread",
] as const;
export type SiteAnswer = (typeof SITE_ANSWERS)[number];

// What a stored or sent value reads as: a listed code, "unreadable" for anything else (an old or
// forged value), or null when there is none.
export function readSiteAnswer(value: unknown): SiteAnswer | "unreadable" | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && (SITE_ANSWERS as readonly string[]).includes(value)
    ? (value as SiteAnswer)
    : "unreadable";
}
