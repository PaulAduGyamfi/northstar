import {
  type AttachAt,
  type AttachResult,
  attachMessage,
  downloadsOf,
  FILES_UNAVAILABLE_MESSAGE,
  type FillFile,
  filesOf,
} from "./attach.js";
import {
  type ByHandValues,
  byHandSite,
  byHandTarget,
  type LabelFill,
  labelFillTarget,
  looksLikeLabelFill,
  looksLikeValues,
} from "./by-hand.js";
import { addPage, northstarPage, type PageCounts, type PageTally, tallyFor } from "./page-tally.js";
import { ADAPTERS, fillTarget, type PrefillPackage, prefillPlan } from "./prefill.js";
import {
  fillByLabels,
  fillPackage,
  fillValues,
  looksLikePackage,
  NO_TAB_MESSAGE,
  type PrefillPorts,
  UNREACHABLE_MESSAGE,
} from "./prefill-run.js";
import type { Settings } from "./settings.js";

// The popup's "Fill this application" (NS-522, ADR-0080 option 1): on Paul's click only, the tab's
// address goes once to the API's one-click match, which answers the application he got ready in
// the web app, if this page is one the pasted code would fill. The fill itself is the pasted code's
// own (`fillPackage`, `fillByLabels`, `fillValues`), each reading the tab again and checking the
// page before it injects, in the main frame only, and never pressing Submit. Plain code over ports
// so tests use fakes; popup.ts only wires it to Chrome. Nothing here is stored or logged.

// A time limit on the request (RES-005), as the pasted code's reads have.
export const MATCH_TIMEOUT_MS = 30_000;

export const NOT_READY_MESSAGE =
  "This page isn't one you got ready. In Northstar, press Fill with the extension on its page first. Or use a one-time code below.";

// A refused page after an earlier one filled (NS-524): ADR-0080 fills one page per go-ahead, so the
// next page needs its own.
export const NEXT_PAGE_MESSAGE =
  "Each page needs its own go-ahead. Press Get the next page ready below, then come back and fill this page.";

// Where the popup keeps its page tally (NS-524): chrome.storage.session in popup.ts, fakes in
// tests. A store that fails never stops a fill.
export type TallyStore = {
  read: () => Promise<PageTally | null>;
  write: (tally: PageTally) => Promise<void>;
  now: () => number;
};

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
    ? AbortSignal.timeout(ms)
    : undefined;
}

// The one request: the tab's address, to the local API, with the extension's key.
export function matchRequest(
  settings: Settings,
  tabUrl: string,
): { url: string; init: RequestInit } {
  const signal = timeoutSignal(MATCH_TIMEOUT_MS);
  return {
    url: `${settings.apiOrigin}/extension/handoff-match`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify({ url: tabUrl }),
      ...(signal ? { signal } : {}),
    },
  };
}

// "For Platform Engineer at Acme: …" when the API named the job, else the result alone. The names
// are the candidate's own job's, shown as text only.
export function aboutPrefix(body: unknown): string {
  if (body === null || typeof body !== "object" || !("about" in body)) return "";
  const about = (body as { about?: unknown }).about;
  if (about === null || typeof about !== "object") return "";
  const { jobTitle, company } = about as { jobTitle?: unknown; company?: unknown };
  const title = typeof jobTitle === "string" && jobTitle.trim() !== "" ? jobTitle.trim() : null;
  const at = typeof company === "string" && company.trim() !== "" ? company.trim() : null;
  if (title && at) return `For ${title} at ${at}: `;
  if (title || at) return `For ${title ?? at}: `;
  return "";
}

// The one-click ports: the pasted code's, plus the attach (NS-523, ADR-0083).
export type OneClickPorts = PrefillPorts & {
  // attachFiles injected into that tab's main frame only, re-checking `at` in the page; null when
  // Chrome refused.
  injectFiles: (
    tabId: number,
    files: FillFile[],
    at: AttachAt,
    names: string[],
  ) => Promise<AttachResult | null>;
};

// What the popup shows: the words, and the files to offer as downloads (those not attached).
export type OneClickResult = { message: string; downloads: FillFile[] };

type Matched =
  | { kind: "package"; body: PrefillPackage }
  | { kind: "by_label"; body: LabelFill }
  | { kind: "by_hand"; body: ByHandValues };

// Where an attach may act on this tab for the matched fill, by the same rule its fill used, with
// the ATS adapter's file field names for a package; null when the tab doesn't pass.
export function attachTarget(
  matched: Matched,
  tabUrl: string,
): { at: AttachAt; names: string[] } | null {
  if (matched.kind === "package") {
    if (!prefillPlan(matched.body, tabUrl).ok) return null;
    const at = fillTarget(tabUrl);
    if (at === null) return null;
    return {
      at: { host: at.hostname, path: at.path, pathPrefix: "" },
      names: [...ADAPTERS[matched.body.ats].files],
    };
  }
  const target =
    matched.kind === "by_label"
      ? labelFillTarget(tabUrl, matched.body.fillAt)
      : matched.body.site === "employer"
        ? matched.body.fillAt
          ? labelFillTarget(tabUrl, matched.body.fillAt)
          : null
        : byHandSite(tabUrl) === matched.body.site
          ? byHandTarget(tabUrl)
          : null;
  if (target === null) return null;
  return { at: { host: target.host, path: null, pathPrefix: target.pathPrefix }, names: [] };
}

// After the fill, on the same press: the armed application's files into the page, where it has a
// fitting input; every other file goes back to the popup as a download.
async function attach(
  matched: Matched,
  files: FillFile[],
  // The tab the match was asked for: its files go to that tab, at that very address, or nowhere.
  // Some sites' page rule is the host alone (Apple, Deloitte, Google's careers host), so a tab Paul
  // switched to on the same site would pass it with another job's form.
  asked: { id: number; url: string },
  ports: OneClickPorts,
) {
  if (files.length === 0) return { words: "", downloads: [] };
  // Read again: the tab must still be the one asked for, on the same address.
  const tab = await ports.activeTab().catch(() => undefined);
  const same = tab?.id === asked.id && tab.url === asked.url;
  const target = same ? attachTarget(matched, asked.url) : null;
  const result =
    target === null || tab?.id === undefined
      ? null
      : await ports.injectFiles(tab.id, files, target.at, target.names).catch(() => null);
  return { words: attachMessage(result, files), downloads: downloadsOf(result, files) };
}

const only = (message: string): OneClickResult => ({ message, downloads: [] });

// The server's flag for files it had but couldn't send (no name, hash or byte comes with it).
const filesUnavailable = (body: unknown): boolean =>
  body !== null &&
  typeof body === "object" &&
  (body as { filesUnavailable?: unknown }).filesUnavailable === true;

export async function runOneClick(
  ports: OneClickPorts,
  tally?: TallyStore,
): Promise<OneClickResult> {
  const checked = await ports.settings().catch(() => null);
  if (checked === null) return only(UNREACHABLE_MESSAGE);
  if (!checked.ok) return only(`${checked.message} Open the extension's options.`);
  // The address of the tab Paul is on, read after his click (activeTab).
  const tab = await ports.activeTab().catch(() => undefined);
  if (tab?.id === undefined || tab.url === undefined) return only(NO_TAB_MESSAGE);
  const { url, init } = matchRequest(checked.settings, tab.url);
  let res: Response;
  try {
    res = await ports.fetch(url, init);
  } catch {
    return only(UNREACHABLE_MESSAGE);
  }
  if (res.status === 401)
    return only("Northstar doesn't know this extension key. Open the extension's options.");
  if (!res.ok) {
    // A refused match in a tab where an earlier page filled is most likely the next page waiting
    // for its own arm. The popup can't tell which application a refused page is for, so this rests
    // on the tab alone; a server error or a limit is never read that way.
    const earlier =
      res.status === 404 && tally ? tallyFor(await tally.read().catch(() => null), tab.id) : null;
    return only(earlier === null ? NOT_READY_MESSAGE : NEXT_PAGE_MESSAGE);
  }
  const body: unknown = await res.json().catch(() => null);
  const prefix = aboutPrefix(body);
  // The page's counts, told by the fill itself only when it finished on this page.
  let counts: PageCounts | null = null;
  const counting: PrefillPorts = {
    ...ports,
    counted: (c) => {
      counts = c;
    },
  };
  const filled = await fillBody(body, counting);
  const page =
    body !== null && typeof body === "object" && "page" in body
      ? northstarPage((body as { page: unknown }).page)
      : null;
  if (tally && page !== null && counts !== null) {
    const done: PageCounts = counts;
    const tabId = tab.id;
    await tally
      .read()
      .catch(() => null)
      .then((previous) => tally.write(addPage(previous, page, tabId, done, tally.now())))
      .catch(() => undefined);
  }
  if (filled === null) return only(NOT_READY_MESSAGE);
  const served = filesOf(body);
  // The armed application had files the server couldn't send: Paul gets them from Northstar.
  if (served.length === 0 && filesUnavailable(body)) {
    return { message: prefix + filled.message + FILES_UNAVAILABLE_MESSAGE, downloads: [] };
  }
  const files = await attach(filled.matched, served, { id: tab.id, url: tab.url }, ports);
  return { message: prefix + filled.message + files.words, downloads: files.downloads };
}

// The served fill, through the pasted code's own steps, or null for an answer of no known kind.
async function fillBody(
  body: unknown,
  ports: PrefillPorts,
): Promise<{ matched: Matched; message: string } | null> {
  const kind =
    body !== null && typeof body === "object" && "fill" in body
      ? String((body as { fill: unknown }).fill)
      : "";
  // Each kind goes to the pasted code's own fill, which checks the page again before it fills.
  if (kind === "package" && looksLikePackage(body)) {
    return { matched: { kind: "package", body }, message: await fillPackage(body, ports) };
  }
  if (kind === "by_label" && looksLikeLabelFill(body)) {
    return { matched: { kind: "by_label", body }, message: await fillByLabels(body, ports) };
  }
  if (kind === "by_hand" && looksLikeValues(body)) {
    return { matched: { kind: "by_hand", body }, message: await fillValues(body, ports) };
  }
  return null;
}
