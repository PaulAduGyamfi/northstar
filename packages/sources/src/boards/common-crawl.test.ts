import type { CallDecision, CallOutcome } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { FetchDeps } from "../fetch.js";
import { termsFor } from "../terms.js";
import {
  boardsInIndex,
  CRAWL_PATTERNS,
  CRAWL_SOURCE,
  type CrawlDeps,
  CrawlIndexUnavailable,
  CrawlPaused,
  crawlAll,
  crawlBoards,
  MAX_CRAWL_PAGES,
  newestCrawl,
  pagesToRead,
} from "./common-crawl.js";

// Common Crawl's index server (NS-330), faked. The answers follow the documented CDX shape (one
// JSON object per line; `showNumPages` answers `{"pages": N}`). Every company is invented; no test
// calls the network.

const CRAWL = "CC-MAIN-2026-44";
const NOW = new Date("2026-12-02T12:00:00Z");

type Reply = { status: number; body: string };

// A fake index server: collinfo, then per pattern a page count and pages by number.
function index(opts: {
  collinfo?: Reply;
  pages?: Record<string, number>;
  page?: (pattern: string, n: number) => Reply;
  status?: (url: URL) => number | null;
  // Pages served by another host, for redirects off the index.
  other?: Record<string, string>;
}) {
  const asked: URL[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    asked.push(url);
    const elsewhere = opts.other?.[url.toString()];
    if (elsewhere !== undefined) return new Response(elsewhere, { status: 200 });
    if (url.searchParams.get("redirect") === "away") {
      return new Response("", { status: 302, headers: { location: "https://cdn.example.com/x" } });
    }
    const forced = opts.status?.(url);
    if (forced) return new Response("busy", { status: forced });
    if (url.pathname === "/collinfo.json") {
      const c = opts.collinfo ?? {
        status: 200,
        body: JSON.stringify([
          { id: CRAWL, name: "November 2026 Index" },
          { id: "CC-MAIN-2026-40", name: "October 2026 Index" },
        ]),
      };
      return new Response(c.body, { status: c.status });
    }
    const pattern = url.searchParams.get("url") ?? "";
    if (url.searchParams.get("showNumPages") === "true") {
      return new Response(JSON.stringify({ pages: opts.pages?.[pattern] ?? 0, pageSize: 1 }));
    }
    const r = opts.page?.(pattern, Number(url.searchParams.get("page"))) ?? {
      status: 200,
      body: "",
    };
    return new Response(r.body, { status: r.status });
  }) as typeof fetch;
  const fetchDeps: FetchDeps = { resolve: async () => ["93.184.216.34"], fetch: fetchImpl };
  return { fetchDeps, asked };
}

function guard() {
  const off = new Set<string>();
  const decisions = new Map<string, CallDecision>();
  const reports: { dependency: string; outcome: CallOutcome }[] = [];
  return {
    off,
    decisions,
    reports,
    guard: {
      isOn: async (s: string) => !off.has(s),
      acquire: async (d: string) => decisions.get(d) ?? ({ allowed: true, probe: false } as const),
      report: async (dependency: string, outcome: CallOutcome) => {
        reports.push({ dependency, outcome });
      },
    },
  };
}

const lines = (...urls: string[]) => urls.map((url) => JSON.stringify({ url })).join("\n");

function deps(i: ReturnType<typeof index>, g = guard()): CrawlDeps {
  return { ...i.fetchDeps, guard: g.guard };
}

function pattern(url: string) {
  const p = CRAWL_PATTERNS.find((x) => x.url === url);
  if (!p) throw new Error(`no pattern ${url}`);
  return p;
}
const LEVER = pattern("jobs.lever.co/*");
const WORKDAY = pattern("myworkdayjobs.com");

describe("termsFor Common Crawl's index (NS-330)", () => {
  it("declares the index server an official API", () => {
    expect(termsFor(`https://index.commoncrawl.org/${CRAWL}-index?url=x`)).toEqual({
      source: "commoncrawl",
      terms: "official-api",
    });
  });
});

describe("newestCrawl (NS-330)", () => {
  it("takes the first crawl collinfo.json lists", async () => {
    expect(await newestCrawl(deps(index({})))).toBe(CRAWL);
  });

  it("refuses a first entry that isn't a crawl id", async () => {
    const i = index({ collinfo: { status: 200, body: JSON.stringify([{ id: "../../x" }]) } });
    await expect(newestCrawl(deps(i))).rejects.toThrow(CrawlIndexUnavailable);
  });

  it("asks nothing while the source is switched off", async () => {
    const i = index({});
    const g = guard();
    g.off.add(CRAWL_SOURCE);
    await expect(newestCrawl(deps(i, g))).rejects.toThrow(CrawlPaused);
    expect(i.asked).toEqual([]);
  });
});

describe("boardsInIndex (NS-330)", () => {
  it("names each board once from board and posting links, http or https", () => {
    const seen = new Set<string>();
    const body = lines(
      "https://jobs.lever.co/initech",
      "http://jobs.lever.co/initech/1b2c3d4e-0000-4000-8000-000000000001",
      "https://jobs.lever.co/globex/2b2c3d4e-0000-4000-8000-000000000002/apply",
    );
    const r = boardsInIndex(body, seen);
    expect([r.boards.map((b) => `${b.ats}:${b.board}`), r.urls, r.badLines]).toEqual([
      ["lever:initech", "lever:globex"],
      3,
      0,
    ]);
  });

  it("counts lines that aren't JSON with a url and reads nothing more from them", () => {
    const body = [
      "not json",
      JSON.stringify({ urlkey: "co,lever,jobs)/initech" }),
      JSON.stringify({ url: 42 }),
      JSON.stringify({ url: `https://jobs.lever.co/${"a".repeat(2_100)}` }),
      JSON.stringify({ url: "https://jobs.lever.co/initech" }),
    ].join("\n");
    const r = boardsInIndex(body, new Set());
    expect([r.boards.length, r.urls, r.badLines]).toEqual([1, 1, 4]);
  });

  it("keeps no board from a host discovery doesn't take, or Lever's EU host", () => {
    const body = lines(
      "https://www.linkedin.com/jobs/view/123",
      "https://jobs.eu.lever.co/initech/1b2c3d4e-0000-4000-8000-000000000001",
      "https://example.com/careers",
    );
    expect(boardsInIndex(body, new Set()).boards).toEqual([]);
  });

  it("skips a board an earlier page already named", () => {
    const seen = new Set(["lever:initech"]);
    expect(boardsInIndex(lines("https://jobs.lever.co/initech"), seen).boards).toEqual([]);
  });
});

describe("pagesToRead (NS-330)", () => {
  it("reads every page when there are fewer than the maximum", () => {
    expect(pagesToRead(2, 3, NOW)).toEqual([0, 1]);
  });

  it("starts somewhere else the next day and wraps around the end", () => {
    const today = pagesToRead(10, 3, NOW);
    const tomorrow = pagesToRead(10, 3, new Date(NOW.getTime() + 86_400_000));
    expect([today.length, new Set(today).size, today[0] === tomorrow[0]]).toEqual([3, 3, false]);
    expect(tomorrow.every((n) => n >= 0 && n < 10)).toBe(true);
  });

  it("reads nothing from an empty index", () => {
    expect(pagesToRead(0, 3, NOW)).toEqual([]);
  });
});

describe("crawlBoards (NS-330)", () => {
  it("reads at most MAX_CRAWL_PAGES pages and gathers their boards", async () => {
    const i = index({
      pages: { "jobs.lever.co/*": 10 },
      page: (_p, n) => ({ status: 200, body: lines(`https://jobs.lever.co/company${String(n)}`) }),
    });
    const r = await crawlBoards(deps(i), CRAWL, LEVER, NOW);
    expect([r.outcome, r.pages, r.boards.length]).toEqual(["ok", MAX_CRAWL_PAGES, MAX_CRAWL_PAGES]);
    // The page count, then the pages: one request each.
    expect(i.asked.length).toBe(1 + MAX_CRAWL_PAGES);
  });

  it("asks only the index server, for the pattern's URLs that answered 200", async () => {
    const i = index({ pages: { "jobs.lever.co/*": 1 } });
    await crawlBoards(deps(i), CRAWL, LEVER, NOW);
    const page = i.asked[1] ?? new URL("https://missing.example.com");
    expect([
      page.hostname,
      page.pathname,
      page.searchParams.get("url"),
      page.searchParams.get("fl"),
      page.searchParams.get("filter"),
      page.searchParams.get("output"),
    ]).toEqual([
      "index.commoncrawl.org",
      `/${CRAWL}-index`,
      "jobs.lever.co/*",
      "url",
      "status:200",
      "json",
    ]);
  });

  it("asks for Workday's whole domain, since each tenant has its own host", async () => {
    const i = index({
      pages: { "myworkdayjobs.com": 1 },
      page: () => ({
        status: 200,
        body: lines("https://initech.wd5.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1"),
      }),
    });
    const r = await crawlBoards(deps(i), CRAWL, WORKDAY, NOW);
    expect([i.asked[0]?.searchParams.get("matchType"), r.boards.map((b) => b.board)]).toEqual([
      "domain",
      ["initech.wd5/careers"],
    ]);
  });

  it("stops the pattern on a 503, keeps what it found and tells the breaker", async () => {
    const g = guard();
    const i = index({
      pages: { "jobs.lever.co/*": 3 },
      page: (_p, n) =>
        n === pagesToRead(3, 3, NOW)[1]
          ? { status: 503, body: "slow down" }
          : { status: 200, body: lines(`https://jobs.lever.co/company${String(n)}`) },
    });
    const r = await crawlBoards(deps(i, g), CRAWL, LEVER, NOW);
    expect([r.outcome, r.pages, r.boards.length, i.asked.length]).toEqual(["failed", 1, 1, 3]);
    expect(g.reports.map((x) => x.outcome.ok)).toEqual([true, true, false]);
    expect(g.reports.every((x) => x.dependency === CRAWL_SOURCE)).toBe(true);
  });

  it("never parses an answer that a redirect took to another host, and doesn't blame the index", async () => {
    const g = guard();
    const i = index({
      pages: { "jobs.lever.co/*": 1 },
      status: () => null,
      other: { "https://cdn.example.com/x": lines("https://jobs.lever.co/initech") },
    });
    // Every page request is redirected away.
    const redirected: CrawlDeps = {
      ...deps(i, g),
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        const u = new URL(String(input));
        if (u.searchParams.has("page")) u.searchParams.set("redirect", "away");
        return i.fetchDeps.fetch(u, init);
      }) as typeof fetch,
    };
    const r = await crawlBoards(redirected, CRAWL, LEVER, NOW);
    expect([r.outcome, r.boards, g.reports.map((x) => x.outcome.ok)]).toEqual([
      "failed",
      [],
      [true],
    ]);
  });

  it("refuses a page count no crawl could have", async () => {
    const i = index({ pages: { "jobs.lever.co/*": 1e300 } });
    const r = await crawlBoards(deps(i), CRAWL, LEVER, NOW);
    expect([r.outcome, i.asked.length]).toEqual(["failed", 1]);
  });

  it.each([
    { name: "a 404 (no captures) is an empty page", status: 404, outcome: "ok", told: true },
    { name: "a 400 is the index answering", status: 400, outcome: "failed", told: true },
    { name: "a 429 counts against the breaker", status: 429, outcome: "failed", told: false },
    { name: "a 500 counts against the breaker", status: 500, outcome: "failed", told: false },
  ])("tells the breaker the truth about one page: $name", async ({ status, outcome, told }) => {
    const g = guard();
    const i = index({ pages: { "jobs.lever.co/*": 1 }, page: () => ({ status, body: "x" }) });
    const r = await crawlBoards(deps(i, g), CRAWL, LEVER, NOW);
    expect([r.outcome, r.boards, g.reports.map((x) => x.outcome.ok)]).toEqual([
      outcome,
      [],
      [true, told],
    ]);
  });

  it("counts no answer at all against the breaker", async () => {
    const g = guard();
    const i = index({ pages: { "jobs.lever.co/*": 1 } });
    const dropped: CrawlDeps = {
      ...deps(i, g),
      fetch: ((input: string | URL | Request, init?: RequestInit) =>
        new URL(String(input)).searchParams.has("page")
          ? Promise.reject(new TypeError("fetch failed"))
          : i.fetchDeps.fetch(input, init)) as typeof fetch,
    };
    const r = await crawlBoards(dropped, CRAWL, LEVER, NOW);
    expect([r.outcome, g.reports.map((x) => x.outcome)]).toEqual([
      "failed",
      [{ ok: true }, { ok: false, error: "TypeError" }],
    ]);
  });

  it("asks nothing when checking the switch fails", async () => {
    const i = index({ pages: { "jobs.lever.co/*": 1 } });
    const g = guard();
    const broken: CrawlDeps = {
      ...deps(i, g),
      guard: { ...g.guard, isOn: async () => Promise.reject(new Error("database down")) },
    };
    const r = await crawlBoards(broken, CRAWL, LEVER, NOW);
    expect([r.outcome, i.asked.length]).toEqual(["paused", 0]);
  });

  it("asks nothing while the breaker holds calls back", async () => {
    const g = guard();
    g.decisions.set(CRAWL_SOURCE, { allowed: false, retryAt: NOW, lastError: "Http503" });
    const i = index({ pages: { "jobs.lever.co/*": 3 } });
    const r = await crawlBoards(deps(i, g), CRAWL, LEVER, NOW);
    expect([r.outcome, i.asked.length]).toEqual(["paused", 0]);
  });

  it("refuses a crawl id that isn't one before asking anything", async () => {
    const i = index({});
    await expect(crawlBoards(deps(i), "CC-MAIN-x/../../", LEVER, NOW)).rejects.toThrow(
      CrawlIndexUnavailable,
    );
    expect(i.asked).toEqual([]);
  });
});

describe("crawlAll (NS-330)", () => {
  it("reads every pattern from the newest crawl and names a board once across them", async () => {
    const i = index({
      pages: { "boards.greenhouse.io/*": 1, "job-boards.greenhouse.io/*": 1 },
      page: () => ({
        status: 200,
        body: lines(
          "https://boards.greenhouse.io/initech",
          "https://job-boards.greenhouse.io/initech/jobs/123",
        ),
      }),
    });
    const r = await crawlAll(deps(i), NOW);
    expect([r.crawl, r.boards.map((b) => `${b.ats}:${b.board}`), r.patterns.length]).toEqual([
      CRAWL,
      ["greenhouse:initech"],
      CRAWL_PATTERNS.length,
    ]);
  });
});
