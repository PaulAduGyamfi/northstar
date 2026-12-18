// The popup's tally on a multi-page form (NS-524). ADR-0080 gives one fill per arm, so Paul arms
// each page in Northstar; the popup remembers, between its openings, what each page's fill did and
// which application it was for, so it can show every page so far and open that application's page
// in Northstar for the next arm or for "I applied". Plain code: popup.ts only wires it to Chrome.
// Only counts and Northstar's own link are kept: never a value, a label, the job site's address or
// the job's names.

// Counts for one page's fill.
export type PageCounts = { filled: number; skipped: number; needsClick: number };
// The application's page in Northstar, the browser tab its pages were filled in (so another job's
// tab never shows it), each page's counts in order, and when the last was added.
export type PageTally = { page: string; tab: number; pages: PageCounts[]; at: number };

// A tally older than this (from its last page) is forgotten: the application has moved on.
export const TALLY_TTL_MS = 2 * 60 * 60 * 1000;
// The most pages one tally keeps; a longer form keeps its latest pages.
export const MAX_PAGES = 30;
// The most a count can read; anything larger is a tampered record.
const MAX_COUNT = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A host on Paul's own machine: the loopback addresses and `localhost` names, where the web app
// runs (the API's NORTHSTAR_WEB_ORIGIN defaults to northstar.localhost).
function localHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "127.0.0.1" || host === "[::1]" || host === "localhost" || host.endsWith(".localhost")
  );
}

// The application's page in Northstar as the API named it, or null for anything else: http(s) on a
// local host, no username, password, query or fragment, and a path that is exactly
// `/pipeline/<uuid>`. The popup opens nothing else.
export function northstarPage(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  const url = URL.parse(raw);
  if (url === null) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "")
    return null;
  if (!localHost(url.hostname)) return null;
  const parts = url.pathname.split("/");
  if (parts.length !== 3 || parts[1] !== "pipeline" || !UUID.test(parts[2] ?? "")) return null;
  return url.href;
}

// A count read back from storage: a whole number from 0 to MAX_COUNT.
function count(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT ? v : null;
}

function pageCounts(raw: unknown): PageCounts | null {
  if (raw === null || typeof raw !== "object") return null;
  const keys = Object.keys(raw);
  if (keys.length !== 3) return null;
  const r = raw as Record<string, unknown>;
  const filled = count(r.filled);
  const skipped = count(r.skipped);
  const needsClick = count(r.needsClick);
  if (filled === null || skipped === null || needsClick === null) return null;
  return { filled, skipped, needsClick };
}

// The stored tally, checked again on the way back (storage is the extension's own, but a record
// from an older version or a bad write must never open a page or show a wrong count), or null
// when there is none, it is malformed or it is older than TALLY_TTL_MS.
export function readTally(raw: unknown, now: number): PageTally | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const r = parsed as Record<string, unknown>;
  const page = northstarPage(r.page);
  const at = typeof r.at === "number" && Number.isFinite(r.at) ? r.at : null;
  const tab = typeof r.tab === "number" && Number.isInteger(r.tab) && r.tab >= 0 ? r.tab : null;
  if (
    page === null ||
    tab === null ||
    at === null ||
    now - at > TALLY_TTL_MS ||
    at - now > TALLY_TTL_MS
  )
    return null;
  if (!Array.isArray(r.pages) || r.pages.length === 0 || r.pages.length > MAX_PAGES) return null;
  const pages: PageCounts[] = [];
  for (const p of r.pages) {
    const counts = pageCounts(p);
    if (counts === null) return null;
    pages.push(counts);
  }
  return { page, tab, pages, at };
}

// The tally after one more page's fill: the next page of the same application, or a new tally for
// another application or after the old one went stale.
export function addPage(
  previous: PageTally | null,
  page: string,
  tab: number,
  counts: PageCounts,
  now: number,
): PageTally {
  const continues =
    previous !== null &&
    previous.page === page &&
    previous.tab === tab &&
    now - previous.at <= TALLY_TTL_MS;
  const pages = [...(continues ? previous.pages : []), counts].slice(-MAX_PAGES);
  return { page, tab, pages, at: now };
}

// What to do after "Get the next page ready" opens the application in Northstar.
export const NEXT_PAGE_STEPS =
  "Northstar opened in a new tab. There, press Fill with the extension. Then come back here and press Fill this application.";
// What to do after "Mark as submitted" opens it. The extension never changes the status itself.
export const MARK_STEPS =
  "Northstar opened in a new tab. There, press I applied, or I submitted it. The extension never presses Submit on the job site.";
// The popup couldn't open Northstar's page.
export const OPEN_FAILED = "Chrome didn't open Northstar. Open the application there yourself.";

// The tally for the tab Paul is on, or null: a tally filled in another tab is another job's.
export function tallyFor(tally: PageTally | null, tab: number | undefined): PageTally | null {
  return tally !== null && tab !== undefined && tally.tab === tab ? tally : null;
}

// What the popup's two buttons need (NS-524): Chrome in popup.ts, fakes in tests.
export type TallyActionPorts = {
  read: () => Promise<PageTally | null>;
  remove: () => Promise<void>;
  // Opens the page in a new tab behind the popup, so the popup stays open to show the steps
  // (Chrome closes a popup that loses focus).
  open: (url: string) => Promise<void>;
  activeTabId: () => Promise<number | undefined>;
};

// The checked Northstar page for this tab's tally, or null.
async function tallyPage(ports: TallyActionPorts): Promise<string | null> {
  const tab = await ports.activeTabId().catch(() => undefined);
  const tally = tallyFor(await ports.read().catch(() => null), tab);
  return tally === null ? null : northstarPage(tally.page);
}

// "Get the next page ready": opens the application's page in Northstar, where Paul's own click
// arms the next page. The extension arms nothing.
export async function nextPage(ports: TallyActionPorts): Promise<string> {
  const page = await tallyPage(ports);
  if (page === null) return OPEN_FAILED;
  return ports.open(page).then(
    () => NEXT_PAGE_STEPS,
    () => OPEN_FAILED,
  );
}

// "Mark as submitted": clears the tally first, then opens the application's page in Northstar,
// where Paul's own "I applied" or "I submitted it" moves it. The extension changes no status.
export async function markSubmitted(ports: TallyActionPorts): Promise<string> {
  const page = await tallyPage(ports);
  if (page === null) return OPEN_FAILED;
  await ports.remove().catch(() => undefined);
  return ports.open(page).then(
    () => MARK_STEPS,
    () => OPEN_FAILED,
  );
}

// Each page's counts in words: "Page 1: 8 filled, 1 couldn't be filled, 2 need your click."
export function tallyLines(tally: PageTally): string[] {
  return tally.pages.map((p, i) => {
    const parts = [`${p.filled} filled`];
    if (p.skipped > 0) parts.push(`${p.skipped} couldn't be filled`);
    if (p.needsClick > 0)
      parts.push(`${p.needsClick} ${p.needsClick === 1 ? "needs" : "need"} your click`);
    return `Page ${i + 1}: ${parts.join(", ")}.`;
  });
}
