import type { CallDecision, CallOutcome } from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { z } from "zod";
import { type FetchDeps, FetchRefused, safeFetch } from "../fetch.js";
import { termsFor } from "../terms.js";
import type { BoardTarget } from "./detect.js";
import { boardOf, MAX_LINK } from "./discover.js";

// Seeding from Common Crawl (NS-330, slice 1): which ATS board pages the public web crawl saw.
// Common Crawl's index server answers "which URLs did the crawl save under this host?" with one
// JSON object per line. Each URL is only a name here: plain code turns it into a whole board with
// NS-317's `boardOf`, and no crawled URL is ever fetched. The index's answer is untrusted text.

export const INDEX = "https://index.commoncrawl.org";
// The kill switch and breaker for the index server, named like a board source's.
export const CRAWL_SOURCE = "source:commoncrawl";
// Index pages read per host pattern a run. One page is one index block (about 3,000 URLs), so a
// run reads a few thousand URLs per ATS; the start page moves each day, so runs cover the rest.
export const MAX_CRAWL_PAGES = 3;
// Lines read from one page, whatever the server sends.
export const MAX_LINES_PER_PAGE = 20_000;

// The ATS hosts asked for, each the way the index server takes it. Workday tenants each have a
// host of their own, so its pattern is the whole domain.
export const CRAWL_PATTERNS = [
  { url: "boards.greenhouse.io/*", matchType: null },
  { url: "job-boards.greenhouse.io/*", matchType: null },
  { url: "jobs.lever.co/*", matchType: null },
  { url: "jobs.ashbyhq.com/*", matchType: null },
  { url: "apply.workable.com/*", matchType: null },
  { url: "jobs.smartrecruiters.com/*", matchType: null },
  { url: "myworkdayjobs.com", matchType: "domain" },
] as const;
export type CrawlPattern = (typeof CRAWL_PATTERNS)[number];

// The monthly crawls' ids, as collinfo.json names them.
const CRAWL_ID = /^CC-MAIN-\d{4}-\d{2}$/;
const CollInfo = z.array(z.object({ id: z.string() }).passthrough()).min(1);
// No crawl has anywhere near this many pages; a larger count is an answer we don't trust.
const NumPages = z.object({ pages: z.number().int().nonnegative().max(1_000_000) }).passthrough();
const Line = z.object({ url: z.string().max(MAX_LINK) }).passthrough();

// The index can't be used this run: no newest crawl, or an answer in a shape we don't know.
export class CrawlIndexUnavailable extends Error {
  override name = "CrawlIndexUnavailable";
}

// The switch is off or the breaker is open: nothing was asked, and a later run tries again.
export class CrawlPaused extends Error {
  override name = "CrawlPaused";
}

// The source's switch and breaker; packages/db in bin.ts, fakes in tests. The poll's own shape.
export type CrawlGuard = {
  isOn: (subsystem: string) => Promise<boolean>;
  acquire: (dependency: string) => Promise<CallDecision>;
  report: (dependency: string, outcome: CallOutcome, probeToken: string | null) => Promise<void>;
};

export type CrawlDeps = FetchDeps & { guard: CrawlGuard };

// One index request, held back unless the switch is on and the breaker allows it. Only the
// server's own failures count against the breaker: no answer, 429 and 5xx.
type Asked = { ok: true; body: string } | { ok: false; why: "paused" | "failed"; status?: number };

// `note.reportFailed` is set when telling the breaker failed, so the caller's span says so.
async function ask(
  deps: CrawlDeps,
  url: string,
  note: { reportFailed: boolean } = { reportFailed: false },
): Promise<Asked> {
  // Declared before any read (ADR-0003): only the index server itself.
  if (termsFor(url).source !== "commoncrawl") return { ok: false, why: "failed" };
  let decision: CallDecision;
  try {
    if (!(await deps.guard.isOn(CRAWL_SOURCE))) return { ok: false, why: "paused" };
    decision = await deps.guard.acquire(CRAWL_SOURCE);
  } catch {
    // The check itself failed (Postgres down): no unguarded call goes out.
    return { ok: false, why: "paused" };
  }
  if (!decision.allowed) return { ok: false, why: "paused" };
  const token = decision.probe ? decision.probeToken : null;
  const report = async (outcome: CallOutcome) => {
    try {
      await deps.guard.report(CRAWL_SOURCE, outcome, token);
    } catch {
      // A report that fails doesn't stop the run; the next call reports again.
      note.reportFailed = true;
    }
  };
  try {
    const res = await safeFetch(deps, url);
    // An answer that ended on another host (a redirect) isn't the index's: never parsed, and not
    // the index failing either.
    if (termsFor(res.url).source !== "commoncrawl") return { ok: false, why: "failed" };
    if (res.status === 429 || res.status >= 500) {
      await report({ ok: false, error: `Http${res.status}` });
      return { ok: false, why: "failed", status: res.status };
    }
    // It answered: a 404 or 400 is the index working, not down.
    await report({ ok: true });
    // The index answers 404 when a pattern has no captures: an empty answer, not a failure.
    if (res.status === 404) return { ok: true, body: "" };
    if (res.status !== 200) return { ok: false, why: "failed", status: res.status };
    return { ok: true, body: res.body };
  } catch (error) {
    // Our own refusal (too big, a private address) is not the server failing.
    if (error instanceof FetchRefused) return { ok: false, why: "failed" };
    await report({ ok: false, error: error instanceof Error ? error.name : "Error" });
    return { ok: false, why: "failed" };
  }
}

const json = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
};

// The newest monthly crawl's id; collinfo.json lists them newest first.
export async function newestCrawl(deps: CrawlDeps): Promise<string> {
  const r = await ask(deps, `${INDEX}/collinfo.json`);
  if (!r.ok && r.why === "paused") throw new CrawlPaused("Common Crawl's index is paused");
  if (!r.ok) throw new CrawlIndexUnavailable("the crawl list couldn't be read");
  const parsed = CollInfo.safeParse(json(r.body));
  const id = parsed.success ? parsed.data[0]?.id : undefined;
  if (id === undefined || !CRAWL_ID.test(id)) {
    throw new CrawlIndexUnavailable("the crawl list didn't name a crawl");
  }
  return id;
}

// Which pages to read: `max` in a row from a start that moves with the UTC day, so day after
// day the run covers the whole index instead of rereading its first pages.
export function pagesToRead(total: number, max: number, now: Date): number[] {
  if (total <= 0) return [];
  const count = Math.min(total, max);
  const day = Math.floor(now.getTime() / 86_400_000);
  const start = (day * count) % total;
  return Array.from({ length: count }, (_, i) => (start + i) % total);
}

// The boards named in one index page, each once (by `seen`, shared across pages and patterns).
// A line that isn't JSON with a short string `url` is counted, never read further.
export function boardsInIndex(
  body: string,
  seen: Set<string>,
): { boards: BoardTarget[]; urls: number; badLines: number } {
  const boards: BoardTarget[] = [];
  let urls = 0;
  let badLines = 0;
  const lines = body.split("\n", MAX_LINES_PER_PAGE);
  for (const raw of lines) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.length > MAX_LINK + 200) {
      badLines++;
      continue;
    }
    const parsed = Line.safeParse(json(line));
    if (!parsed.success) {
      badLines++;
      continue;
    }
    urls++;
    // The crawl saved http and https alike; the name is the same board, and nothing is fetched.
    const board = boardOf(parsed.data.url.replace(/^http:\/\//i, "https://"));
    if (!board) continue;
    const key = `${board.ats}:${board.board}`;
    if (seen.has(key)) continue;
    seen.add(key);
    boards.push(board);
  }
  return { boards, urls, badLines };
}

export type PatternResult = {
  pattern: string;
  boards: BoardTarget[];
  pages: number;
  urls: number;
  badLines: number;
  // `paused`: the switch is off or the breaker held it back; `failed`: the server failed or
  // answered in a shape we don't know. Boards read before either are kept.
  outcome: "ok" | "paused" | "failed";
};

function query(crawl: string, p: CrawlPattern, extra: string): string {
  const params = new URLSearchParams({ url: p.url, output: "json" });
  if (p.matchType) params.set("matchType", p.matchType);
  // One index block a page keeps each answer small (well under safeFetch's 2 MB).
  params.set("pageSize", "1");
  return `${INDEX}/${crawl}-index?${params.toString()}${extra}`;
}

// One host pattern's boards from one crawl: the page count first, then at most MAX_CRAWL_PAGES
// pages. A failed or held-back request stops this pattern; the boards found so far stay.
export async function crawlBoards(
  deps: CrawlDeps,
  crawl: string,
  p: CrawlPattern,
  now: Date,
  seen: Set<string> = new Set(),
): Promise<PatternResult> {
  if (!CRAWL_ID.test(crawl)) throw new CrawlIndexUnavailable("not a crawl id");
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("discover.crawl", async (span): Promise<PatternResult> => {
      const note = { reportFailed: false };
      const result: PatternResult = {
        pattern: p.url,
        boards: [],
        pages: 0,
        urls: 0,
        badLines: 0,
        outcome: "ok",
      };
      try {
        const count = await ask(deps, query(crawl, p, "&showNumPages=true"), note);
        const pages = count.ok ? NumPages.safeParse(json(count.body)) : null;
        if (!count.ok || !pages?.success) {
          result.outcome = !count.ok && count.why === "paused" ? "paused" : "failed";
          return result;
        }
        for (const page of pagesToRead(pages.data.pages, MAX_CRAWL_PAGES, now)) {
          const r = await ask(
            deps,
            query(crawl, p, `&fl=url&filter=status:200&page=${String(page)}`),
            note,
          );
          if (!r.ok) {
            result.outcome = r.why;
            break;
          }
          const found = boardsInIndex(r.body, seen);
          result.pages++;
          result.urls += found.urls;
          result.badLines += found.badLines;
          result.boards.push(...found.boards);
        }
        return result;
      } finally {
        // Counts and the host pattern only: never a board name or crawled URL.
        span.setAttributes({
          "discover.crawl": crawl,
          "discover.pattern": p.url,
          "discover.pages": result.pages,
          "discover.urls": result.urls,
          "discover.boards": result.boards.length,
          "discover.bad_lines": result.badLines,
          "discover.outcome": result.outcome,
        });
        if (note.reportFailed) span.setAttribute("discover.breaker_report_failed", true);
        if (result.outcome === "failed") {
          span.setStatus({ code: SpanStatusCode.ERROR, message: "CrawlPatternFailed" });
        }
        span.end();
      }
    });
}

export type CrawlRun = { crawl: string; boards: BoardTarget[]; patterns: PatternResult[] };

// Every pattern from the newest crawl, boards each once across patterns.
export async function crawlAll(deps: CrawlDeps, now: Date): Promise<CrawlRun> {
  const crawl = await newestCrawl(deps);
  const seen = new Set<string>();
  const patterns: PatternResult[] = [];
  for (const p of CRAWL_PATTERNS) patterns.push(await crawlBoards(deps, crawl, p, now, seen));
  return { crawl, boards: patterns.flatMap((r) => r.boards), patterns };
}
