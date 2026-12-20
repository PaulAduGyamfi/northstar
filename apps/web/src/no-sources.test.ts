import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { JOB_FILTERS, jobSearch, OPEN_UNVERIFIED, OPEN_UNVERIFIED_LINE } from "./jobs";
import { SITES } from "./plain-words";
import { visibleText } from "./plain-words.test";

// NS-484 (Paul, 2026-12-17: "don't state our sources, that is confidential and the user on the UI
// shouldn't see that"). No text a person can see names a job-data provider or the way Northstar
// finds jobs. The list lives here, in code, never in the UI. A job's own posting link, the
// employer and the site a person applies on stay visible, so job-site names are not on it, and
// neither is a person's own profile ("your LinkedIn headline") or their own Gmail.
export const SOURCE_DENYLIST = [
  // The monthly hiring thread on a discussion board, and its host.
  "hacker\\s*news",
  "y\\s*combinator",
  "who(?:'s|\u2019s| is) hiring",
  // The public web index behind automatic discovery, and crawling in general.
  "common\\s*crawl",
  "(?:public|web) index",
  "crawl(?:s|ed|er|ing)?",
  "algolia",
  // Feeds.
  "rss",
  "(?:atom|json|job) feeds?",
  "feeds",
  // The job alert provider, as a source of jobs (not a person's own profile there).
  "linked\\s*in(?:'s|\u2019s)? (?:job )?(?:alerts?|jobs?|emails?|postings?|only)",
  "from linked\\s*in",
  "easy apply",
];
export const SOURCE_RE = new RegExp(`\\b(?:${SOURCE_DENYLIST.join("|")})\\b`, "i");
// The discussion board's short name, in capitals only ("hn" is a code elsewhere).
const SHORT_NAME = /\bHN\b/;

// Words a person meets outside the page's text: what a screen reader says and a tooltip shows.
// The shared reader treats these attributes as code, so this test reads them itself.
const SPOKEN =
  /\b(?:aria-label|aria-description|alt|placeholder|title)=\{?\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g;
export function spokenText(source: string): string[] {
  return [...source.matchAll(SPOKEN)].map((m) => m[2] ?? "").filter((t) => /[A-Za-z]/.test(t));
}

export const namesSource = (text: string): boolean => SOURCE_RE.test(text) || SHORT_NAME.test(text);

const WEB = join(import.meta.dirname, "..");
const REPO = join(WEB, "..", "..");
const EXTENSION = join(REPO, "apps", "extension");

function codeUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : codeUnder(path);
    return /\.(tsx?|js)$/.test(name) && !/\.test\.tsx?$|\.d\.ts$/.test(name) ? [path] : [];
  });
}

// A static page's text: tags, scripts and styles left out.
function pageText(html: string): string[] {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .split(/<[^>]*>/)
    .map((t) => t.trim())
    .filter((t) => /[A-Za-z]/.test(t));
}

// Every surface a person reads: the web app and its service worker, the extension's popup and
// options, and the feed lines, health reasons, part names and push words the pages show as sent.
const SHOWN_FROM_DOMAIN = ["feed.ts", "health.ts", "part-names.ts", "push-payload.ts"];

function shownText(): { where: string; text: string }[] {
  const code = [
    ...codeUnder(join(WEB, "app")),
    ...codeUnder(join(WEB, "src")),
    join(WEB, "public", "sw.js"),
    ...codeUnder(join(EXTENSION, "src")),
  ];
  const fromCode = code.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return [...visibleText(source), ...spokenText(source)].map((text) => ({
      where: relative(REPO, file),
      text,
    }));
  });
  const pages = readdirSync(join(EXTENSION, "static"))
    .filter((f) => f.endsWith(".html"))
    .flatMap((f) =>
      pageText(readFileSync(join(EXTENSION, "static", f), "utf8")).map((text) => ({
        where: `apps/extension/static/${f}`,
        text,
      })),
    );
  // In the domain files a whole string that is one lowercase word is a code, not text.
  const domain = SHOWN_FROM_DOMAIN.flatMap((f) => {
    const path = join(REPO, "packages", "domain", "src", f);
    return visibleText(readFileSync(path, "utf8"))
      .filter((text) => !/^[a-z_]+$/.test(text))
      .map((text) => ({ where: `packages/domain/src/${f}`, text }));
  });
  return [...fromCode, ...pages, ...domain];
}

// On the screens about finding jobs, the alert provider's name can only mean a source, so there
// even its bare name ("a badge reading the provider", a filter option) fails. Elsewhere it may be
// a person's own profile.
const JOB_SCREENS = [
  "apps/web/app/jobs",
  "apps/web/app/scan-status.tsx",
  "apps/web/src/jobs.ts",
  "apps/web/src/manual-scan.ts",
  "apps/web/src/scanning.ts",
  // The extension's list-page refusal (NS-486).
  "apps/extension/src/cards.ts",
];
const BARE_NAME = /\blinked\s*in\b/i;

// NS-486: a link inside the app shows in the address bar and on hover, so it names no source
// either. A job's own posting link is left out on purpose: the user opens it to save the job.
const INTERNAL_LINK = /(["'`])(\/(?!\/)[^"'`\s]*)\1/g;
function internalLinks(source: string): string[] {
  return [...source.matchAll(INTERNAL_LINK)].map((m) => m[2] ?? "");
}
// The denylist matches whole words, so an address's separators become spaces first
// ("source=job-feeds" reads "source job feeds"). A stray "%" in code stays as written.
const decoded = (link: string): string => {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
};
const namesInAddress = (link: string): boolean =>
  namesSource(decoded(link).replace(/[-_+=&?/]/g, " ")) || BARE_NAME.test(link);

describe("no job sources on screen", () => {
  it("catches each kind of source a person must never see named", () => {
    for (const planted of [
      "Northstar found a company in a public web index",
      "New jobs from the Hacker News hiring posts",
      "Ask HN: Who is hiring?",
      "Northstar crawled the company's site",
      "Job feeds are paused.",
      "Checking Gmail for LinkedIn alerts from the past 30 days.",
      "Jobs from LinkedIn alerts and links you saved.",
      "Saved from LinkedIn",
      "Easy Apply postings may stay here.",
    ])
      expect(namesSource(planted), planted).toBe(true);
  });

  it("reads what a screen reader says and a tooltip shows, not only the page's text", () => {
    const spoken = spokenText(
      '<button aria-label="Check LinkedIn alerts" title={"From a job feed"} className="x" />',
    );
    expect(spoken).toEqual(["Check LinkedIn alerts", "From a job feed"]);
    expect(spoken.every(namesSource)).toBe(true);
  });

  it("leaves a person's own profile, the site to apply on and plain words alone", () => {
    for (const fine of [
      "Your LinkedIn headline",
      "These strengths come from your LinkedIn or your website.",
      "Applying on Greenhouse",
      "Checking Gmail for job alert emails from the past 30 days.",
      "Northstar found a company hiring for roles like yours",
      "Activity history",
      "a job list",
    ])
      expect(namesSource(fine), fine).toBe(false);
  });

  // NS-592: the badge for a posting Northstar can't check names neither how Northstar found the job
  // nor which job site's software runs it, so it reads the same whatever the site.
  it("keeps the can't-confirm-it's-open words free of any source or job site's name", () => {
    const siteNames = new RegExp(
      `\\b(?:${[...Object.keys(SITES), ...Object.values(SITES), "oracle", "icims", "taleo"].join("|")})\\b`,
      "i",
    );
    for (const words of [OPEN_UNVERIFIED, OPEN_UNVERIFIED_LINE])
      expect([namesSource(words), siteNames.test(words)], words).toEqual([false, false]);
  });

  it("finds no source named in any text the app, the extension or the shown lines can show", () => {
    const hits = shownText()
      .filter(({ text }) => namesSource(text))
      .map(({ where, text }) => `${where}: ${text}`);
    expect(hits).toEqual([]);
  });

  it("never shows the alert provider's name at all on the screens about finding jobs", () => {
    expect(BARE_NAME.test("From an alert")).toBe(false);
    expect(BARE_NAME.test("LinkedIn")).toBe(true);
    const hits = shownText()
      .filter(
        ({ where, text }) => JOB_SCREENS.some((s) => where.startsWith(s)) && BARE_NAME.test(text),
      )
      .map(({ where, text }) => `${where}: ${text}`);
    expect(hits).toEqual([]);
  });

  it("reads the app's own links and catches one that names a source", () => {
    expect(
      internalLinks('<a href="/jobs?source=linkedin">x</a> href={`/jobs?from=job-feeds`}'),
    ).toEqual(["/jobs?source=linkedin", "/jobs?from=job-feeds"]);
    expect(namesInAddress("/jobs?source=linkedin")).toBe(true);
    expect(namesInAddress("/jobs?from=job-feeds")).toBe(true);
    expect(namesInAddress("/jobs?q=100%")).toBe(false);
    expect(namesInAddress("/jobs?source=alerts")).toBe(false);
  });

  it("finds no source named in any link the web app writes into its code", () => {
    const hits = [...codeUnder(join(WEB, "app")), ...codeUnder(join(WEB, "src"))].flatMap((file) =>
      internalLinks(readFileSync(file, "utf8"))
        .filter(namesInAddress)
        .map((link) => `${relative(REPO, file)}: ${link}`),
    );
    expect(hits).toEqual([]);
  });

  it("builds every jobs filter address without naming a source, even from an old address", () => {
    const addresses = [...Object.keys(JOB_FILTERS.source), "linkedin"].flatMap((source) => {
      const search = jobSearch({ source, view: "suggested", page: "2" });
      return [search.path, search.href(), search.href({ view: "older" }), search.href({ page: 3 })];
    });
    expect(addresses.filter(namesInAddress)).toEqual([]);
    expect(jobSearch({ source: "linkedin" }).href()).toBe("/jobs?source=alerts");
  });
});
