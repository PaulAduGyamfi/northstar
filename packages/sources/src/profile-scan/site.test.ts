import { PROFILE_FINDING_CODES, ProfileFinding } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { auditSiteHtml } from "./site.js";

// A synthetic personal site with everything a recruiter looks for (invented person, example.com).
const PERSON = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Person",
  name: "Alex Example",
  sameAs: ["https://github.com/alex-example", "https://www.linkedin.com/in/alex-example"],
});
const FULL = `<!doctype html><html><head>
<title>Alex Example · Backend engineer</title>
<meta name="description" content="Backend engineer who builds payment systems.">
<meta property="og:title" content="Alex Example">
<meta property="og:description" content="Backend engineer who builds payment systems.">
<script type="application/ld+json">${PERSON}</script>
</head><body>
<a href="/files/alex-example-resume.pdf">Resume</a>
<a href="mailto:alex@example.com">Email me</a>
</body></html>`;
const URL_ = "https://alex.example.com/";

const codes = (url: string, html: string) => auditSiteHtml(url, html).map((f) => f.code);

describe("auditSiteHtml (NS-530, PRF-003)", () => {
  it("finds nothing on a site that has every part", () => {
    expect(auditSiteHtml(URL_, FULL)).toEqual([]);
  });

  it("finds every part missing on an empty page, each once and in a fixed order", () => {
    expect(codes("http://alex.example.com/", "<html><body></body></html>")).toEqual([
      "site_not_https",
      "site_no_title",
      "site_no_description",
      "site_no_open_graph",
      "site_no_person_schema",
      "site_no_resume_link",
      "site_no_contact",
    ]);
  });

  it("answers only site codes, each a valid finding with no subject", () => {
    for (const f of auditSiteHtml("http://x.example.com", "<p>hi</p>")) {
      expect(ProfileFinding.safeParse(f).success).toBe(true);
      expect(PROFILE_FINDING_CODES.site as readonly string[]).toContain(f.code);
      expect(f.subject).toBeNull();
    }
  });

  it("reads a blank title or description as missing", () => {
    const html = FULL.replace(
      "<title>Alex Example · Backend engineer</title>",
      "<title>  </title>",
    ).replace(
      'name="description" content="Backend engineer who builds payment systems."',
      'name="description" content=" "',
    );
    expect(codes(URL_, html)).toEqual(["site_no_title", "site_no_description"]);
  });

  it("needs both og:title and og:description", () => {
    expect(
      codes(URL_, FULL.replace('<meta property="og:title" content="Alex Example">', "")),
    ).toEqual(["site_no_open_graph"]);
  });

  it("finds a Person inside a @graph, and reads one with no https sameAs as missing links", () => {
    const graph = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "WebSite", name: "x" },
        { "@type": ["Person"], name: "Alex", sameAs: "javascript:alert(1)" },
      ],
    });
    const html = FULL.replace(PERSON, graph);
    expect(codes(URL_, html)).toEqual(["site_no_profile_links"]);
  });

  it("skips a broken JSON-LD block and still finds the Person in the next one", () => {
    const html = FULL.replace(
      `<script type="application/ld+json">${PERSON}</script>`,
      `<script type="application/ld+json">{ not json</script><script type="application/ld+json">${PERSON}</script>`,
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  it("takes a CV link by its words or its address, and a contact page by its words", () => {
    const html = FULL.replace(
      '<a href="/files/alex-example-resume.pdf">Resume</a>',
      '<a href="/cv.pdf">Download</a>',
    ).replace(
      '<a href="mailto:alex@example.com">Email me</a>',
      '<a href="/about">Get in touch</a>',
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  it("takes an accented Résumé link by its words", () => {
    const html = FULL.replace(
      '<a href="/files/alex-example-resume.pdf">Resume</a>',
      '<a href="/files/a.pdf">My Résumé</a>',
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  it("reads og:title from a property even when the tag's name is blank", () => {
    const html = FULL.replace(
      '<meta property="og:title" content="Alex Example">',
      '<meta name="" property="og:title" content="Alex Example">',
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  it("doesn't count a bare mailto with no address as a contact path", () => {
    const html = FULL.replace('href="mailto:alex@example.com"', 'href="mailto:"');
    expect(codes(URL_, html)).toEqual(["site_no_contact"]);
  });

  it("reads an unparseable address as not https", () => {
    expect(codes("not a url", FULL)).toEqual(["site_not_https"]);
  });

  it("reads one tag with a huge unbroken attribute name in linear time", () => {
    for (const tag of ["meta", "a"]) {
      const html = `<${tag} ${"a".repeat(200_000)}><${tag} x="${"b".repeat(200_000)}>`;
      const started = Date.now();
      auditSiteHtml(URL_, html);
      expect(Date.now() - started).toBeLessThan(2_000);
    }
  });

  it("reads a page of tags full of spaces ending in a stray quote in linear time", () => {
    const html = `<meta${" ".repeat(8_000)}"><a${" ".repeat(8_000)}=>`.repeat(120);
    const started = Date.now();
    auditSiteHtml(URL_, html);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("still reads a meta tag whose attributes are unquoted or out of order", () => {
    const html = FULL.replace(
      '<meta name="description" content="Backend engineer who builds payment systems.">',
      "<meta content=Engineer name=description>",
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  it("reads a large page of unclosed links in linear time", () => {
    const html = `<title>t</title>${"<a href=x>".repeat(100_000)}`;
    const started = Date.now();
    auditSiteHtml(URL_, html);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
