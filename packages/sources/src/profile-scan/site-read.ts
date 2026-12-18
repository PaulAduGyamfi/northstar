import { SpanStatusCode, trace } from "@opentelemetry/api";
import { type FetchDeps, safeFetch } from "../fetch.js";
import { fetched, robotsBlock } from "../research/site.js";
import { companySiteTerms } from "../terms.js";

// The personal site read (NS-530 slice 6b, PRF-003): the one page at the URL Paul typed for his
// own site, on his click. As the company site read does (NS-283): terms declared before any read
// (ADR-0003), robots.txt asked first, both through `safeFetch` (https, public addresses, 2 MB,
// 15 s). Unlike it, a shared host (`github.io`, a blog platform) is allowed: it is Paul's own
// page there. The page is untrusted text (NFR-SEC-004): only `auditSiteHtml` reads it, and
// nothing in it is followed, run, stored or logged.

export type ProfileSiteRefusal =
  // Not a URL Northstar reads: another scheme, a port, a user name or password in it.
  | "invalid"
  // An http: address: not read, and the scan answers `site_not_https`.
  | "not_https"
  | "terms"
  | "robots_disallow"
  | "robots_unreadable"
  // The page: not a 200, not HTML, or it ended on another host.
  | "http_error"
  | "not_html"
  | "off_domain"
  | "fetch_refused"
  | "unreachable";

export type ProfileSiteRead =
  | { ok: true; url: string; html: string }
  | { ok: false; reason: ProfileSiteRefusal };

// The URL typed is at most this long, as the API takes it.
export const MAX_SITE_URL = 2_000;

export async function readProfileSite(deps: FetchDeps, rawUrl: string): Promise<ProfileSiteRead> {
  const tracer = trace.getTracer("@northstar/sources");
  return tracer.startActiveSpan("profile.site_read", async (span) => {
    try {
      const result = await readSite(deps, rawUrl);
      // The outcome only: never the URL, host or page.
      span.setAttribute("profile.site.result", result.ok ? "read" : result.reason);
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).name });
      throw error;
    } finally {
      span.end();
    }
  });
}

// The two names of one site: a page on `example.com` may end on `www.example.com` and back.
const sameSite = (a: string, b: string): boolean =>
  a.replace(/^www\./, "") === b.replace(/^www\./, "");

async function readSite(deps: FetchDeps, rawUrl: string): Promise<ProfileSiteRead> {
  if (rawUrl.length > MAX_SITE_URL) return { ok: false, reason: "invalid" };
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.username || url.password || url.port) return { ok: false, reason: "invalid" };
  if (url.protocol === "http:") return { ok: false, reason: "not_https" };
  if (url.protocol !== "https:") return { ok: false, reason: "invalid" };
  // The fragment is the browser's alone; it never reaches the site.
  url.hash = "";
  const asked = url.href;
  // Declared before any read.
  if (companySiteTerms(asked).terms === "prohibited") return { ok: false, reason: "terms" };

  // Every fetch keeps the host out of its span: Paul's own domain names him.
  // robots.txt is obeyed for the path asked, not only for the home page.
  const path = url.pathname + url.search;
  const blocked = await robotsBlock(deps, url.hostname, true, path);
  if (blocked) return { ok: false, reason: blocked };

  const page = await fetched(() => safeFetch(deps, asked, { hideHost: true }));
  if (!page.ok) return page;
  const p = page.value;
  // The page must end on the same site: safeFetch follows redirects itself, so a page that ended
  // elsewhere was read but is dropped here, unaudited.
  const ended = new URL(p.url);
  const host = ended.hostname;
  // A redirect may name a port the typed URL couldn't: that is another server, not this site.
  if (!sameSite(host, url.hostname) || ended.port !== "") {
    return { ok: false, reason: "off_domain" };
  }
  // A page served by the other name answers to that host's own robots.txt too.
  if (host !== url.hostname) {
    const otherBlocked = await robotsBlock(deps, host, true, ended.pathname + ended.search);
    if (otherBlocked) return { ok: false, reason: otherBlocked };
  }
  if (p.status !== 200) return { ok: false, reason: "http_error" };
  if (!/^\s*text\/html\b/i.test(p.contentType)) return { ok: false, reason: "not_html" };
  return { ok: true, url: p.url, html: p.body };
}
