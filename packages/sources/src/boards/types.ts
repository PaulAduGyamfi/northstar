import type { Extraction } from "../extraction.js";
import { FetchRefused } from "../fetch.js";

// What every board reader shares (NS-282: split out of list.ts so a feed reader such as hn.ts can
// use them without importing list.ts, which imports it).

// A board with more open postings than this is read up to here (tens of thousands would stall the
// pass); the rest wait for a later ticket.
export const MAX_POSTINGS = 2_000;

export type BoardPosting = {
  // The posting's canonical link, the same one `jobs add` would store for it.
  url: string;
  extraction: Extraction;
};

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
