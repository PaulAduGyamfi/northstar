import type { Extraction } from "../extraction.js";
import { FetchRefused, isPermanentRefusal } from "../fetch.js";

// What every board reader shares (NS-282: split out of list.ts so a feed reader such as hn.ts can
// use them without importing list.ts, which imports it).

// A board with more open postings than this is read up to here (tens of thousands would stall the
// pass); the rest wait for a later ticket.
export const MAX_POSTINGS = 2_000;

export type BoardPosting = {
  // The posting's canonical link, the same one `jobs add` would store for it.
  url: string;
  extraction: Extraction;
  expiresAt?: Date;
  // Where its details are, for a listing that gives none (NS-374 item 30): read by the poll only
  // for a posting it is about to save. Built from the listing's own checked fields.
  detail?: PostingDetail;
};

export type PostingDetail =
  | { kind: "workday"; host: string; tenant: string; site: string; path: string }
  | { kind: "smartrecruiters"; company: string; id: string };

// The board can't be read this time (an error status, or JSON in a shape we don't know). The
// poll backs the board off; the message is plain words, never the response body.
// `status` is the HTTP status when the board answered with one (NS-330: callers tell a board that
// is gone from an ATS that is failing).
export class BoardUnavailable extends Error {
  override name = "BoardUnavailable";
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

// The breaker for boards Northstar found itself on one ATS (NS-330): their own, so nothing a found
// board does (a gone tenant, a DNS failure, a burst) can pause Paul's own boards on that ATS. The
// kill switch stays `source:<ats>`, so switching an ATS off stops both.
export const foundBreaker = (ats: string): string => `source:${ats}:found`;

// The breaker for reading saved jobs' descriptions again (#794 item 30's backfill): its own, so a
// run of failed posting reads can never pause Paul's own boards on that ATS. The kill switch stays
// `source:<ats>`, so switching an ATS off stops it too.
export const detailsBreaker = (ats: string): string => `source:${ats}:details`;

// Did the ATS answer, so this failure is the board's and not the ATS's (NS-330)? A board that is
// gone (404) or answers in a shape we don't know is the ATS working; no answer, 429 and 5xx are
// not. Only those may count against the ATS's breaker for a board Northstar found itself.
// Our own refusal (a found Workday tenant whose host no longer resolves, a body too big) is not
// the ATS failing either.
export function atsAnswered(error: unknown): boolean {
  if (error instanceof FetchRefused) return true;
  return (
    error instanceof BoardUnavailable &&
    (error.status === null || (error.status !== 429 && error.status < 500))
  );
}

// Is this board gone for good (NS-357)? A 404 or 410 says the board doesn't exist any more, and a
// safe-fetcher refusal every try gets (too big, too many redirects, a link it never reads) comes
// back the same on every poll. Such a board is quarantined at once, for Paul to fix or retry, and
// its read counts as the ATS answering. A failure that may pass (no answer, 429, 5xx, a name that
// doesn't resolve now, an answer in a shape we don't know) is not gone.
const GONE_STATUSES = new Set([404, 410]);

export function boardGone(error: unknown): boolean {
  if (isPermanentRefusal(error)) return true;
  return (
    error instanceof BoardUnavailable && error.status !== null && GONE_STATUSES.has(error.status)
  );
}
