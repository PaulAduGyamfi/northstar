import { isGoogleRefusal } from "@northstar/inbox";
import { LlmTransportError } from "@northstar/llm";
import { isPermanentRefusal } from "@northstar/sources";
import { PERMANENT } from "./workflows/types.js";

// Permanent errors (NS-357, RES-007): an upstream answer that won't change on a retry. An activity
// throws one as `ApplicationFailure.nonRetryable(<class>, PERMANENT)`, so Temporal tries it once,
// and the workflow turns it into a dead letter that says trying again won't help. Anything not
// named here stays retryable: being wrongly retried is safer than wrongly giving up.

// The ApplicationFailure type; also listed in each workflow's `nonRetryableErrorTypes`.
export { PERMANENT };

export type PermanentReason = "google_refused" | "model_refused" | "fetch_refused";

// The fixed code for a permanent error, else null.
export function permanentReason(error: unknown): PermanentReason | null {
  // Google answered that the read is wrong (400, 404, a 403 that isn't a rate limit).
  if (isGoogleRefusal(error)) return "google_refused";
  // Claude answered that the request is wrong (400, 401, 403, 404, 413, 422).
  if (error instanceof LlmTransportError && !error.retryable) return "model_refused";
  // Our safe fetcher refused the link, or the site's answer (too big, too many redirects), the
  // same way every try; a host that doesn't resolve now isn't named here (NS-357 slice 2).
  if (isPermanentRefusal(error)) return "fetch_refused";
  return null;
}
