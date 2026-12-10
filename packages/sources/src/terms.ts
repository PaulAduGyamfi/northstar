// Every job source declares its terms status (.claude/rules/gateways.md, ADR-0003). `prohibited`
// sites are never fetched: Paul captures them himself (`jobs add --text`, later the extension).

export type Terms = "official-api" | "public-feed" | "user-session-capture" | "prohibited";

export type SourceTerms = { source: string; terms: Terms };

// Sites whose terms forbid automated access, matched on the registrable domain so a subdomain or
// a country site counts too (uk.indeed.com, indeed.co.uk, www.glassdoor.ca).
const PROHIBITED = [
  /(^|\.)linkedin\.com$/,
  /(^|\.)lnkd\.in$/,
  /(^|\.)indeed\.[a-z.]+$/,
  /(^|\.)glassdoor\.[a-z.]+$/,
  // YC's site and Work at a Startup (NS-288, #477): their terms haven't been read, and Work at a
  // Startup needs a sign-in, so Paul saves a posting himself (`jobs add --text`). Every YC host but
  // `news.ycombinator.com`, where the HN thread's postings link (NS-282).
  /^(?!news\.)([a-z0-9-]+\.)*ycombinator\.com$/,
  /(^|\.)workatastartup\.com$/,
];

const ATS_HOSTS: [RegExp, string][] = [
  [/^(boards|job-boards)\.greenhouse\.io$/, "greenhouse"],
  [/^jobs\.(eu\.)?lever\.co$/, "lever"],
  [/^jobs\.ashbyhq\.com$/, "ashby"],
  [/\.myworkdayjobs\.com$/, "workday"],
  [/^(api|jobs|careers)\.smartrecruiters\.com$/, "smartrecruiters"],
  // The board APIs NS-115 polls, on their own hosts.
  [/^(boards-api\.greenhouse\.io|api\.lever\.co|api\.ashbyhq\.com)$/, "ats-api"],
  // HN's documented public search API (NS-282): the monthly "Who is hiring?" thread.
  [/^hn\.algolia\.com$/, "hn"],
  // Common Crawl's public URL index server (NS-330): which ATS board pages the crawl saw. Not an
  // ATS, but a documented public API read through its own endpoint, with no login or scraping.
  // Paul read its terms of use (https://commoncrawl.org/terms-of-use) on 2026-12-02 and found them
  // fine for a personal job-search tool (#593). Its only caller is `jobs discover`, off until he
  // sets DISCOVERY_SEED=on.
  [/^index\.commoncrawl\.org$/, "commoncrawl"],
];

// Public, but not a documented API: the endpoint behind Workable's embeddable jobs widget.
const PUBLIC_FEEDS: [RegExp, string][] = [
  [/^apply\.workable\.com$/, "workable"],
  // Oracle Recruiting Cloud candidate sites (NS-391): each employer's own careers site, on its own
  // `<tenant>.fa.<region>.oraclecloud.com` host, read at Paul's request like any careers page.
  [/^[a-z0-9]+(?:-[a-z0-9]+)*\.fa\.[a-z]{2,4}\d{1,3}\.oraclecloud\.com$/, "oracle"],
];

export function termsFor(url: string): SourceTerms {
  let host: string;
  try {
    // Trailing dots name the same host (`www.linkedin.com.`), so it must not slip past a pattern.
    host = new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return { source: "invalid", terms: "prohibited" };
  }
  if (PROHIBITED.some((re) => re.test(host))) return { source: host, terms: "prohibited" };
  for (const [re, source] of ATS_HOSTS) {
    // The ATSs publish these job-board endpoints for anyone to read.
    if (re.test(host)) return { source, terms: "official-api" };
  }
  for (const [re, source] of PUBLIC_FEEDS) {
    if (re.test(host)) return { source, terms: "public-feed" };
  }
  // A company's own careers page: public, read once at Paul's request.
  return { source: "careers-page", terms: "public-feed" };
}

// A company's own site (NS-283), read once per snapshot from a domain Paul entered (`jobs
// domains`), only where its robots.txt allows. Declared before any read: a prohibited site or an
// ATS host is refused (a board is read through its own API, never as a company site).
export function companySiteTerms(url: string): SourceTerms {
  const declared = termsFor(url);
  if (declared.terms !== "public-feed" || declared.source !== "careers-page") {
    return { source: declared.source, terms: "prohibited" };
  }
  return { source: "company-site", terms: "public-feed" };
}
