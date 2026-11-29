import type { Settings } from "./settings.js";

// The plain logic behind "Save to Northstar" (NS-128): what is taken from the page, the request
// to the API, and what Paul is told. popup.ts only wires these to the browser.

// The API takes at most this much page text (MAX_PAGE_TEXT in apps/api/src/capture.ts).
export const MAX_TEXT = 20_000;
const MAX_TITLE = 500;
// The longest URL the API takes (apps/api/src/capture.ts).
const MAX_URL = 2048;

export type Page = { url: string; title: string; text: string };

// How long the popup waits for the API (RES-005, NS-176): the server's worst case is a page fetch,
// extraction with retries and a scoring pass. Past it, Paul sees the "couldn't reach" message.
export const CAPTURE_TIMEOUT_MS = 5 * 60_000;

// What is sent for the page, or null when there is nothing to send: only http(s) pages with
// text (never the browser's own chrome:// pages).
export function pageCapture(page: Page): Page | null {
  if (!/^https?:\/\//.test(page.url) || page.url.length > MAX_URL) return null;
  const text = page.text.trim().slice(0, MAX_TEXT);
  if (text.length === 0) return null;
  const title = page.title.trim();
  return { url: page.url, title: title.length <= MAX_TITLE ? title : "", text };
}

// A signal that aborts after `ms`. Plain setTimeout (not AbortSignal.timeout) so tests can drive
// it with fake timers; the popup closes with the request either way.
function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
  return controller.signal;
}

// The request: JSON to the local API with the extension's own token, nothing else.
export function captureRequest(settings: Settings, page: Page): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/jobs/capture`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify(page),
      signal: timeoutSignal(CAPTURE_TIMEOUT_MS),
    },
  };
}

type Answer = {
  status?: string;
  found?: string[];
  missing?: string[];
  reason?: string | null;
};

const UNEXPECTED =
  "Northstar's answer didn't make sense to the extension. Reload the extension, then try again.";

// One plain sentence for the API's answer.
export function resultMessage(httpStatus: number, body: unknown): string {
  if (httpStatus === 401) {
    return "Northstar didn't accept the extension key. Check it in the extension's options.";
  }
  if (httpStatus === 429) {
    return "Too many wrong keys. Wait a minute, then check the key in the extension's options.";
  }
  // The API answered but refused the request itself: this extension is older or newer than it.
  // The status code stays out of the words (NS-304); reloading picks up the current build.
  if (httpStatus === 400 || httpStatus === 403 || httpStatus === 413 || httpStatus === 415) {
    return "Northstar couldn't read this request. Reload the extension, then try again.";
  }
  if (httpStatus >= 500) {
    return "Northstar hit a problem saving this page. Try again in a minute.";
  }
  // No answer at all (the fetch threw): nothing is listening, so Northstar isn't running.
  if (httpStatus === 0)
    return "Northstar isn't running on this computer. Start it, then try again.";
  // Something answered, but not as Northstar does (another program on that port, or an older or
  // newer Northstar): don't claim it isn't running.
  if (httpStatus !== 200 || typeof body !== "object" || body === null) return UNEXPECTED;
  const a = body as Answer;
  switch (a.status) {
    case "created": {
      const found = a.found?.length ? ` Found: ${a.found.join(", ")}.` : "";
      const missing = a.missing?.length ? ` Missing: ${a.missing.join(", ")}.` : "";
      return `Saved to Northstar.${found}${missing}`;
    }
    case "merged":
      return "Saved: added as another source for a job already in Northstar.";
    case "unchanged":
      return "Already in Northstar.";
    // Since NS-305 the server's reason is already one everyday sentence (CAPTURE_REASONS in
    // apps/api/src/capture.ts); it is shown as it is, with a plain fallback if it is missing.
    case "refused":
      return (
        a.reason ?? "Northstar couldn't save this page. Open the job's own page and try again."
      );
    case "not_a_job":
      return "Northstar couldn't read a job on this page. Try saving it from the job's own page.";
    case "failed":
      return a.reason ?? "Northstar couldn't read this page in time. Try again in a minute.";
    default:
      return UNEXPECTED;
  }
}
