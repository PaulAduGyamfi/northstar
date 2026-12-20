import type { SiteAnswer } from "@northstar/domain";
import type { SendAnswer } from "./lever-check.js";

// The job site's answer after a press, as one fixed code (NS-562, ADR-0094), from what the driver
// already watched (NS-553, NS-569, NS-575): the same readings the `pnpm start` line words. Fixed
// values in, one code out: never a URL, status number, body or page text. It decides nothing:
// the verdict, the handoff, Status and retries never read it (ADR-0088).

// Hosted Lever: whether the form's one POST left, and then how the site answered, or why not.
export function leverSiteAnswer(seen: {
  posted: boolean;
  checkAsked: number;
  checkAnswered: boolean | "unread";
  sendRefused: number;
  how: SendAnswer | null;
}): SiteAnswer {
  if (seen.posted) {
    const how = seen.how;
    if (how === null) return "lever_sent_unread";
    if (how.endedOn === "receipt") return "lever_receipt_address";
    if (how.endedOn === "other") return "lever_other_address";
    if (how.answer === "same_page" || how.answer === "waiting") return "lever_no_answer_yet";
    if (how.answer === "new_page") return "lever_form_again";
    return "lever_sent_unread";
  }
  if (seen.sendRefused > 0) return "lever_guard_refused";
  if (seen.checkAnswered === true) return "lever_check_answered";
  if (seen.checkAnswered === false)
    return seen.checkAsked > 0 ? "lever_check_unanswered" : "lever_check_never_asked";
  return "lever_not_sent_unread";
}

// Ashby's answer codes (`ashbySubmitResult`) to the page's, the most cautious first: one refusal
// or error among several answers is the one shown, never a success beside it.
const ASHBY_ORDER: readonly (readonly [string, SiteAnswer])[] = [
  ["application_blocked", "ashby_refused"],
  ["graphql_error", "ashby_error"],
  ["api_error", "ashby_error"],
  ["form_returned", "ashby_form_returned"],
  ["body_unavailable", "ashby_unread"],
  ["body_unclassified", "ashby_unread"],
  ["success_reported", "ashby_success_reported"],
];

// Ashby: how many application requests went out, whether any answered, and the answers read.
export function ashbySiteAnswer(seen: {
  submitRequests: number;
  answered: boolean;
  results: readonly string[];
}): SiteAnswer {
  if (seen.submitRequests === 0) return "ashby_no_application_seen";
  if (seen.results.length === 0) return seen.answered ? "ashby_unread" : "ashby_no_answer_seen";
  // An answer code this list doesn't know reads as unread.
  if (seen.results.some((r) => !ASHBY_ORDER.some(([code]) => code === r))) return "ashby_unread";
  for (const [code, answer] of ASHBY_ORDER) if (seen.results.includes(code)) return answer;
  return "ashby_unread";
}
