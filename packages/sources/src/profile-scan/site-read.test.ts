import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeWeb } from "../test/fake-web.js";
import { MAX_SITE_URL, readProfileSite } from "./site-read.js";

// Reading the user's own site (NS-530 slice 6b) against a fake web. Synthetic hosts and pages
// only; no test touches the network.

const SITE = "https://alex.example.com/about";
const ROBOTS = "https://alex.example.com/robots.txt";
const HTML = "<title>Alex Example</title><p>Backend engineer.</p>";
const PAGE = { body: HTML };

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => trace.disable());
beforeEach(() => exporter.reset());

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

  it("never reads a page whose own path robots.txt keeps out", async () => {
    const web = fakeWeb({ [ROBOTS]: { body: "User-agent: *\nDisallow: /about" }, [SITE]: PAGE });
    expect(await readProfileSite(web.deps, SITE)).toEqual({
      ok: false,
      reason: "robots_disallow",
    });
    expect(web.asked).toEqual([ROBOTS]);
  });

  it("reads a page when robots.txt keeps out only other paths", async () => {
    const web = fakeWeb({ [ROBOTS]: { body: "User-agent: *\nDisallow: /drafts" }, [SITE]: PAGE });
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: true, url: SITE, html: HTML });
  });

  it("follows the www name back to the bare host and asks its robots.txt too", async () => {
    const www = "https://www.alex.example.com/about";
    const web = fakeWeb({ [www]: { status: 301, location: SITE }, [SITE]: PAGE });
    expect(await readProfileSite(web.deps, www)).toEqual({ ok: true, url: SITE, html: HTML });
    expect(web.asked).toEqual(["https://www.alex.example.com/robots.txt", www, SITE, ROBOTS]);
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

  it("drops a page a redirect moved to another port of the same host", async () => {
    const web = fakeWeb({
      [SITE]: { status: 302, location: "https://alex.example.com:8443/about" },
      "https://alex.example.com:8443/about": PAGE,
    });
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: false, reason: "off_domain" });
  });

  it("keeps the site's host and page out of every span", async () => {
    const www = "https://www.alex.example.com/about";
    const web = fakeWeb({ [SITE]: { status: 301, location: www }, [www]: PAGE });
    await readProfileSite(web.deps, SITE);
    const spans = exporter.getFinishedSpans();
    expect(spans.map((s) => s.name).sort()).toEqual([
      "profile.site_read",
      "source.fetch",
      "source.fetch",
      "source.fetch",
    ]);
    const fetches = spans.filter((s) => s.name === "source.fetch");
    expect(fetches.map((s) => s.attributes["server.address"])).toEqual([
      "hidden",
      "hidden",
      "hidden",
    ]);
    const all = JSON.stringify(spans.map((s) => s.attributes));
    expect(all).not.toContain("alex");
    expect(all).not.toContain("Backend engineer");
  });

  it("answers fetch_refused for a site on a private address", async () => {
    const web = fakeWeb({ [SITE]: PAGE }, ["alex.example.com"]);
    expect(await readProfileSite(web.deps, SITE)).toEqual({ ok: false, reason: "fetch_refused" });
  });
});
