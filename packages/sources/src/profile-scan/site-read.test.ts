import { describe, expect, it } from "vitest";
import { fakeWeb } from "../test/fake-web.js";
import { MAX_SITE_URL, readProfileSite } from "./site-read.js";

// Reading the user's own site (NS-530 slice 6b) against a fake web. Synthetic hosts and pages
// only; no test touches the network.

const SITE = "https://alex.example.com/about";
const ROBOTS = "https://alex.example.com/robots.txt";
const HTML = "<title>Alex Example</title><p>Backend engineer.</p>";
const PAGE = { body: HTML };

describe("readProfileSite", () => {
  it("asks robots.txt first, then reads the page's HTML with where it ended", async () => {
    const web = fakeWeb({ [SITE]: PAGE });
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: true, url: SITE, html: HTML });
    expect(web.asked).toEqual([ROBOTS, SITE]);
  });

  it("reads a page on a shared host, since it is the user's own", async () => {
    const page = "https://alex-example.github.io/";
    const web = fakeWeb({ [page]: PAGE });
    expect(await readProfileSite(web.deps, page)).toEqual({ ok: true, url: page, html: HTML });
  });

  it("reads nothing for an http address, answering not_https", async () => {
    const web = fakeWeb({ "http://alex.example.com/": PAGE });
    expect(await readProfileSite(web.deps, "http://alex.example.com/")).toEqual({
      ok: false,
      reason: "not_https",
    });
    expect(web.asked).toEqual([]);
  });

  it("refuses another scheme, a port, credentials or an over-long URL without reading", async () => {
    const web = fakeWeb({});
    const reasons = [];
    for (const url of [
      "ftp://alex.example.com/",
      "https://alex.example.com:8443/",
      "https://me:secret@alex.example.com/",
      "not a url",
      `https://alex.example.com/${"a".repeat(MAX_SITE_URL)}`,
    ]) {
      const read = await readProfileSite(web.deps, url);
      reasons.push(read.ok ? "read" : read.reason);
    }
    expect(reasons).toEqual(["invalid", "invalid", "invalid", "invalid", "invalid"]);
    expect(web.asked).toEqual([]);
  });

  it("never reads the page when robots.txt keeps every agent out", async () => {
    const web = fakeWeb({ [ROBOTS]: { body: "User-agent: *\nDisallow: /" }, [SITE]: PAGE });
    expect(await readProfileSite(web.deps, SITE)).toEqual({
      ok: false,
      reason: "robots_disallow",
    });
    expect(web.asked).toEqual([ROBOTS]);
  });

  it("refuses a site whose terms forbid reading it before asking anything", async () => {
    const web = fakeWeb({});
    expect(await readProfileSite(web.deps, "https://www.linkedin.com/in/alex-example")).toEqual({
      ok: false,
      reason: "terms",
    });
    expect(web.asked).toEqual([]);
  });

  it("drops a page that ended on another site", async () => {
    const web = fakeWeb({
      [SITE]: { status: 302, location: "https://elsewhere.example.net/" },
      "https://elsewhere.example.net/": PAGE,
    });
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: false, reason: "off_domain" });
  });

  it("follows the www name and asks that host's robots.txt too", async () => {
    const www = "https://www.alex.example.com/about";
    const web = fakeWeb({ [SITE]: { status: 301, location: www }, [www]: PAGE });
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: true, url: www, html: HTML });
    expect(web.asked).toEqual([ROBOTS, SITE, www, "https://www.alex.example.com/robots.txt"]);
  });

  it("answers http_error and not_html for a page it can't audit", async () => {
    const missing = fakeWeb({ [SITE]: { status: 500 } });
    const pdf = fakeWeb({ [SITE]: { body: "%PDF", contentType: "application/pdf" } });
    expect([
      await readProfileSite(missing.deps, SITE),
      await readProfileSite(pdf.deps, SITE),
    ]).toEqual([
      { ok: false, reason: "http_error" },
      { ok: false, reason: "not_html" },
    ]);
  });

  it("answers fetch_refused for a site on a private address", async () => {
    const web = fakeWeb({ [SITE]: PAGE }, ["alex.example.com"]);
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: false, reason: "fetch_refused" });
  });
});
