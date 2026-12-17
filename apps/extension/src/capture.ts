import { employerJobUrl } from "./employer-url.js";
import { DETAILS_GRACE_MS, type JobDetails, readCompanyAction } from "./linkedin-posting.js";
import type { Settings } from "./settings.js";

// The plain logic behind "Save to Northstar" (NS-128): what is taken from the page, the request
// to the API, and what Paul is told. popup.ts only wires these to the browser.

// The API takes at most this much page text (MAX_PAGE_TEXT in apps/api/src/capture.ts).
export const MAX_TEXT = 20_000;
const MAX_TITLE = 500;
// The longest URL the API takes (apps/api/src/capture.ts).
const MAX_URL = 2048;

type TabPage = { url: string; title: string; text: string };
export type Page = TabPage & {
  linkedinPostingId?: string;
  externalApply?: true;
  details?: JobDetails;
};
type Snapshot = TabPage & { applyHrefs?: string[] };

// Runs once in the active tab on Save. Chrome serializes this function, so it
// must have no runtime dependencies. Never visit an Apply link from the tab.
export function readPage(): Snapshot {
  // biome-ignore lint/performance/useDomNodeTextContent: innerText excludes scripts and hidden elements.
  const text = document.body?.innerText ?? "";
  const page = { url: location.href, title: document.title, text };
  const links = document.querySelectorAll<HTMLAnchorElement>(
    'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
  );
  if (!links.length || links.length > 10) return page;
  const applyHrefs = [];
  for (const link of Array.from(links)) {
    if (!link.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (link.href.length > 8192) return page;
    applyHrefs.push(link.href);
  }
  return { ...page, applyHrefs };
}

// Repeated header and footer actions must agree on one external job.
export function companyDestination(hrefs: unknown): string | null {
  if (!Array.isArray(hrefs) || !hrefs.length || hrefs.length > 10) return null;
  let destination: string | null = null;
  for (const href of hrefs) {
    const next = typeof href === "string" && employerJobUrl(href);
    if (!next || (destination && next !== destination)) return null;
    destination = next;
  }
  return destination;
}

const LINKEDIN = /(^|\.)linkedin\.com$/;
// A job can appear on its own page or selected in LinkedIn search.
function employerPosting({ url, applyHrefs }: Snapshot) {
  const destination = companyDestination(applyHrefs);
  if (!destination) return null;
  const page = URL.parse(url);
  if (page?.protocol !== "https:" || page.username || page.password || page.port) return null;
  if (!LINKEDIN.test(page.hostname)) return { url: destination, externalApply: true as const };
  const linkedinPostingId = selectedLinkedinId(page);
  return linkedinPostingId ? { url: destination, linkedinPostingId } : null;
}

export function selectedLinkedinId(page: URL) {
  if (!page.pathname.startsWith("/jobs/")) return null;
  const pathId = /^\/jobs\/view\/(?:[^/]+-)?([1-9]\d{0,19})\/?$/.exec(page.pathname)?.[1];
  const selected = page.searchParams.getAll("currentJobId");
  const linkedinPostingId = pathId ?? selected[0];
  if (
    !linkedinPostingId ||
    !/^[1-9]\d{0,19}$/.test(linkedinPostingId) ||
    selected.length > 1 ||
    (selected.length && selected[0] !== linkedinPostingId)
  )
    return null;
  return linkedinPostingId;
}

// How long the popup waits for the API (RES-005, NS-176): the server's worst case is a page fetch,
// extraction with retries and a scoring pass. Past it, Paul sees the "couldn't reach" message.
export const CAPTURE_TIMEOUT_MS = 5 * 60_000;

// What is sent for the page, or null when there is nothing to send: only http(s) pages with
// text (never the browser's own chrome:// pages).
export function pageCapture(page: Snapshot): Page | null {
  if (!/^https?:\/\//.test(page.url) || page.url.length > MAX_URL) return null;
  const text = page.text.trim().slice(0, MAX_TEXT);
  if (text.length === 0) return null;
  const title = page.title.trim();
  const posting = employerPosting(page) ?? { url: page.url };
  return { ...posting, title: title.length <= MAX_TITLE ? title : "", text };
}

// On an explicit save read the selected posting's scoped job description from the open tab.
// Preserve the usual active-tab capture when no structured posting is available.
export async function captureTab(tabId: number, raw?: string): Promise<Page | null> {
  const page = raw ? URL.parse(raw) : null;
  const id =
    page?.origin === "https://www.linkedin.com" && !page.username && !page.password
      ? selectedLinkedinId(page)
      : null;
  let destination: string | null = null;
  if (page && id) {
    const deadline = Date.now() + DETAILS_GRACE_MS;
    while (true) {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: readCompanyAction,
        args: [page.href, id],
      });
      const result = frame?.result;
      if (!result || result === "stop" || result === "missing") return null;
      const url = companyDestination(result.hrefs);
      if (destination && destination !== url) return null;
      if (!url) break;
      destination = url;
      const { details } = result;
      if (details) {
        return {
          url,
          linkedinPostingId: id,
          title: details.title ?? "",
          text: details.description,
          details,
        };
      }
      if (Date.now() >= deadline) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    }
  }
  const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage });
  if (!injected?.result || (id && page?.href !== injected.result.url)) return null;
  const captured = pageCapture(injected.result);
  const applyUrl = captured?.linkedinPostingId ? captured.url : null;
  return id && applyUrl !== destination ? null : captured;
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
export function resultMessage(httpStatus: number, body: unknown, savedUrl?: string): string {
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
  const hint =
    savedUrl && LINKEDIN.test(URL.parse(savedUrl)?.hostname ?? "")
      ? " No clear company link was found. Save from the employer’s site to add one."
      : "";
  switch (a.status) {
    case "created": {
      const found = a.found?.length ? ` Found: ${a.found.join(", ")}.` : "";
      const missing = a.missing?.length ? ` Missing: ${a.missing.join(", ")}.` : "";
      return `Saved to Northstar.${found}${missing}${hint}`;
    }
    case "merged":
      return `Saved: added as another source for a job already in Northstar.${hint}`;
    case "unchanged":
      return `Already in Northstar.${hint}`;
    // Worded from the status alone (NS-305): the server's `reason` is never shown, so no text it
    // sends, now or later, can reach the popup. The words match CAPTURE_REASONS in
    // apps/api/src/capture.ts.
    case "refused":
      return "Northstar couldn't use this page's address. Open the job's own page and try again.";
    case "not_a_job":
      return "Northstar couldn't read a job on this page. Try saving it from the job's own page.";
    case "failed":
      return "Northstar couldn't read this page. Try again in a minute.";
    default:
      return UNEXPECTED;
  }
}
