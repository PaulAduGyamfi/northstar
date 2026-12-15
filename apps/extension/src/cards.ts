import { companyDestination } from "./capture.js";
import type { Settings } from "./settings.js";

// "Save every job on this page" (NS-329): the plain logic behind the popup's second button. The
// reader runs once in Paul's tab when he clicks, on the page as it is: it never scrolls, pages,
// opens a link or a tab, or leaves anything behind. popup.ts only wires these to the browser.

// At most this many cards a click, and each card's limits (MAX_CARDS, MAX_CARD_TEXT and
// MAX_CARD_TITLE in apps/api/src/capture-list.ts).
export const MAX_CARDS = 50;
export const MAX_CARD_TEXT = 1_000;
export const MAX_CARD_TITLE = 300;
const MAX_URL = 2048;

export type JobCard = { url: string; title: string; text: string };
type ReadCard = JobCard & { applyHrefs?: string[] };

// The few page parts the reader uses, so tests can hand it a stand-in page. In Chrome these are
// the real document and elements.
export type CardElement = {
  readonly href?: string;
  readonly innerText: string;
  readonly parentElement: CardElement | null;
  getAttribute(name: string): string | null;
  checkVisibility(options: CheckVisibilityOptions): boolean;
  querySelectorAll(selector: string): ArrayLike<CardElement>;
};
export type CardDocument = {
  readonly body: CardElement | null;
  querySelectorAll(selector: string): ArrayLike<CardElement>;
};

// Runs inside the page (chrome.scripting.executeScript), so it must use nothing from this module:
// every helper and limit is inside it. `doc` and `pageUrl` are for tests; Chrome passes nothing.
export function readJobCards(doc?: CardDocument | null, pageUrl?: string | null): ReadCard[] {
  const d = doc ?? (document as unknown as CardDocument);
  const base = pageUrl ?? location.href;
  // `links`: a page with thousands of links is read no further than this, so a huge or hostile
  // page can't hold Paul's tab.
  const max = { cards: 50, text: 1_000, title: 300, url: 2048, levels: 6, links: 2_000 };
  // Job sites whose links name one posting (the hosts the server's detectAts reads).
  const atsHost =
    /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|myworkdayjobs\.com)$/;
  // A job word in the path, followed by more (an id or a slug): a menu's "/jobs" is no posting.
  const jobPath = /\/(jobs?|careers?|positions?|postings?|openings?|vacanc(y|ies))\/[^/?#]+/i;

  // A link's own address without its fragment, or null when it isn't a single job's web link.
  const jobLink = (href: string | undefined): string | null => {
    if (!href) return null;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      return null;
    }
    // https only: the server takes no plain-http link.
    if (u.protocol !== "https:") return null;
    u.hash = "";
    const url = u.href;
    if (url.length > max.url) return null;
    // On a job site, a posting is at least two parts deep (`/<company>/<id>`): `/<company>` alone
    // is the company's whole board.
    const parts = u.pathname.split("/").filter((p) => p !== "");
    const ats = atsHost.test(u.hostname.toLowerCase()) && parts.length >= 2;
    return ats || jobPath.test(u.pathname) ? url : null;
  };
  const visible = (el: CardElement) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const clean = (s: string) =>
    s
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line !== "")
      .join("\n");
  // The text Paul sees, one line per line on screen.
  const textOf = (el: CardElement) =>
    // biome-ignore lint/performance/useDomNodeTextContent: innerText is the text Paul sees; textContent would add hidden elements and script contents.
    clean(el.innerText);
  const companyAction = (a: CardElement) =>
    a.getAttribute("aria-label")?.toLowerCase() === "apply on company website";
  // A card may pair one listing with an external Apply action. Stop before
  // reaching the next listing so its destination never leaks into this one.
  const cardLinks = (el: CardElement) => {
    let first: string | null = null;
    const applyHrefs: string[] = [];
    const anchors = el.querySelectorAll("a[href]");
    if (anchors.length > max.links) return null;
    for (const a of Array.from(anchors)) {
      if (companyAction(a)) {
        if (!visible(a) || a.getAttribute("aria-disabled") === "true") continue;
        if (!a.href || a.href.length > 8192 || applyHrefs.length === 10) return null;
        applyHrefs.push(a.href);
        continue;
      }
      const url = jobLink(a.href);
      if (url && first === null) first = url;
      else if (url && url !== first) return null;
    }
    return { first, applyHrefs };
  };

  const cards: ReadCard[] = [];
  const seen = new Set<string>();
  const anchors = d.querySelectorAll("a[href]");
  for (let i = 0; i < anchors.length && i < max.links && cards.length < max.cards; i++) {
    const a = anchors[i];
    if (!a || !visible(a)) continue;
    const action = companyAction(a);
    if (action && a.getAttribute("aria-disabled") === "true") continue;
    const url = jobLink(a.href);
    if (!url || seen.has(url)) continue;

    // The card: the largest element around the link, a few levels up, that holds no other job
    // and isn't too long to be one card.
    let card: CardElement = a;
    let applyHrefs: string[] = [];
    let hasTitle = false;
    let up = a.parentElement;
    for (let level = 0; up && up !== d.body && level < max.levels; level++) {
      // The text check first: it stops at a list's container before its links are counted.
      if (textOf(up).length > max.text) break;
      const links = cardLinks(up);
      if (!links) break;
      if (action && links.first) {
        hasTitle = true;
        break;
      }
      if (!links.first && links.applyHrefs.length > 1) break;
      applyHrefs = links.applyHrefs;
      card = up;
      up = up.parentElement;
    }
    // An action paired with a title is saved once, from the title link.
    if (hasTitle) continue;
    // Mark it before reading the text so an empty card is never climbed twice.
    seen.add(url);
    const text = textOf(card).slice(0, max.text);
    if (text === "") continue;
    const own = textOf(a).split("\n")[0] ?? "";
    cards.push({
      url,
      title: own.slice(0, max.title),
      text,
      ...(applyHrefs.length ? { applyHrefs } : {}),
    });
  }
  return cards;
}

// What is sent: web links within the server's limits, at most 50 (a check on what the page
// handed back, since the page's own script could change what the reader saw).
export function cardsToSend(found: unknown): JobCard[] {
  if (!Array.isArray(found)) return [];
  const cards: JobCard[] = [];
  for (const c of found) {
    if (cards.length >= MAX_CARDS) break;
    if (typeof c !== "object" || c === null) continue;
    const { url, title, text, applyHrefs } = c as Record<string, unknown>;
    if (typeof url !== "string" || !/^https:\/\//.test(url) || url.length > MAX_URL) continue;
    if (typeof text !== "string" || text.trim() === "") continue;
    cards.push({
      url: companyDestination(applyHrefs) ?? url,
      title: typeof title === "string" ? title.slice(0, MAX_CARD_TITLE) : "",
      text: text.trim().slice(0, MAX_CARD_TEXT),
    });
  }
  return cards;
}

// Job sites whose terms forbid automated reading (termsFor's PROHIBITED in packages/sources): a
// list on one of them isn't read at all, even when its cards link elsewhere (ADR-0003).
const PROHIBITED_LIST_SITES = [
  /(^|\.)linkedin\.com$/,
  /(^|\.)lnkd\.in$/,
  /(^|\.)indeed\.[a-z.]+$/,
  /(^|\.)glassdoor\.[a-z.]+$/,
  /^(?!news\.)([a-z0-9-]+\.)*ycombinator\.com$/,
  /(^|\.)workatastartup\.com$/,
];

// Whether the tab's list may be read: an https page whose site allows it. An unknown address
// (Chrome didn't say) is read; the server still leaves out each prohibited card.
export function listPageAllowed(tabUrl: string | undefined): boolean {
  if (tabUrl === undefined) return true;
  let host: string;
  try {
    host = new URL(tabUrl).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return false;
  }
  return !PROHIBITED_LIST_SITES.some((re) => re.test(host));
}

export const PROHIBITED_LIST_WORDS =
  "Northstar doesn't read job lists on this site. Open a job and use Save to Northstar there.";

// How long the popup waits: the server starts no card after 4 minutes, and a last card's model
// call (3 tries of 90 s) and the scoring pass fit in the rest (RES-005).
export const LIST_TIMEOUT_MS = 10 * 60_000;

// What the popup says while saving: a Chrome popup closes when Paul clicks elsewhere.
export const SAVING_WORDS = "Saving… Keep this window open until it's done.";

// What Paul is told when the request threw: the popup stopped waiting (the server goes on saving,
// so the next click finds those jobs already saved), or nothing answered at all.
export function listErrorMessage(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return "Northstar is still saving these jobs. Wait a minute, then click Save every job on this page again to see what's left.";
  }
  return listMessage(0, null);
}

function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
  return controller.signal;
}

// The request: JSON to the local Northstar with the extension's own key, nothing else.
export function listRequest(
  settings: Settings,
  cards: JobCard[],
): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/jobs/capture-list`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify({ cards }),
      signal: timeoutSignal(LIST_TIMEOUT_MS),
    },
  };
}

const jobs = (n: number) => (n === 1 ? "1 job" : `${n} jobs`);

// The button and the line under it once the page is read.
export function foundWords(n: number): { button: string; line: string } {
  if (n === 0) {
    return {
      button: "Save every job on this page",
      line: "Northstar didn't find any jobs on this page. Try it on a page that lists jobs.",
    };
  }
  return {
    button: `Save ${jobs(n)} from this page`,
    line: `Northstar found ${jobs(n)} on this page. Check it's the list you want, then save.`,
  };
}

type ListAnswer = {
  saved: number;
  alreadySaved: number;
  leftOut: number;
  notJobs: number;
  failed: number;
  notTried: number;
  stoppedBy: "paused" | "time" | null;
};

const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function isListAnswer(body: unknown): body is ListAnswer {
  if (typeof body !== "object" || body === null) return false;
  const a = body as Record<string, unknown>;
  return (
    ["saved", "alreadySaved", "leftOut", "notJobs", "failed", "notTried"].every((k) =>
      count(a[k]),
    ) &&
    (a.stoppedBy === null || a.stoppedBy === "paused" || a.stoppedBy === "time")
  );
}

const UNEXPECTED =
  "Northstar's answer didn't make sense to the extension. Reload the extension, then try again.";

// What Paul is told after saving: one short sentence per kind of outcome, counts only.
export function listMessage(httpStatus: number, body: unknown): string {
  if (httpStatus === 401) {
    return "Northstar didn't accept the extension key. Check it in the extension's options.";
  }
  if (httpStatus === 429) {
    return "Too many wrong keys. Wait a minute, then check the key in the extension's options.";
  }
  if (httpStatus === 409) {
    return "Northstar is still saving another list. Wait a minute, then try again.";
  }
  if (httpStatus === 400 || httpStatus === 403 || httpStatus === 413 || httpStatus === 415) {
    return "Northstar couldn't read this request. Reload the extension, then try again.";
  }
  if (httpStatus >= 500) return "Northstar hit a problem saving these jobs. Try again in a minute.";
  if (httpStatus === 0)
    return "Northstar isn't running on this computer. Start it, then try again.";
  if (httpStatus !== 200 || !isListAnswer(body)) return UNEXPECTED;
  const a = body;
  const was = (n: number) => (n === 1 ? "1 was" : `${n} were`);
  const parts: string[] = [];
  const onlyAlready =
    a.saved === 0 && a.alreadySaved > 0 && a.leftOut + a.notJobs + a.failed + a.notTried === 0;
  if (onlyAlready) {
    parts.push(
      a.alreadySaved === 1
        ? "Nothing new: that job was already saved."
        : `Nothing new: all ${a.alreadySaved} were already saved.`,
    );
  } else {
    if (a.saved > 0) parts.push(`Saved ${a.saved} new ${a.saved === 1 ? "job" : "jobs"}.`);
    if (a.alreadySaved > 0) parts.push(`${was(a.alreadySaved)} already saved.`);
  }
  if (a.leftOut > 0) {
    parts.push(
      `${a.leftOut === 1 ? "1 is" : `${a.leftOut} are`} on a site Northstar doesn't read, like LinkedIn. Open ${a.leftOut === 1 ? "it" : "each one"} and use Save to Northstar there.`,
    );
  }
  if (a.notJobs > 0) {
    parts.push(`${a.notJobs === 1 ? "1 didn't" : `${a.notJobs} didn't`} look like a job.`);
  }
  if (a.failed > 0) parts.push(`Northstar couldn't read ${a.failed}. Try again in a minute.`);
  if (a.notTried > 0) {
    parts.push(
      a.stoppedBy === "paused"
        ? `${was(a.notTried)} not saved because Northstar's AI help is paused. Try again later.`
        : `${was(a.notTried)} not saved yet. Click Save every job on this page again to finish.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : "Northstar didn't save anything from this page.";
}
