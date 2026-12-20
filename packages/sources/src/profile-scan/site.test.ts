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
<meta property="og:image" content="https://alex.example.com/og.png">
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

  it("flags a page with link preview text but no og:image (NS-594)", () => {
    const html = FULL.replace(
      '<meta property="og:image" content="https://alex.example.com/og.png">',
      "",
    );
    expect(codes(URL_, html)).toEqual(["site_no_og_image"]);
  });

  it("reads an empty og:image as missing", () => {
    const html = FULL.replace('content="https://alex.example.com/og.png"', 'content=" "');
    expect(codes(URL_, html)).toEqual(["site_no_og_image"]);
  });

  it("asks for the text first, never the image too, on a page with no preview text", () => {
    const html = FULL.replace('<meta property="og:title" content="Alex Example">', "").replace(
      '<meta property="og:image" content="https://alex.example.com/og.png">',
      "",
    );
    expect(codes(URL_, html)).toEqual(["site_no_open_graph"]);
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

  it("still reads a meta tag whose attributes are unquoted or out of order", () => {
    const html = FULL.replace(
      '<meta name="description" content="Backend engineer who builds payment systems.">',
      "<meta content=Engineer name=description>",
    );
    expect(codes(URL_, html)).toEqual([]);
  });

  // Hostile pages must cost time in line with their size. Each case is timed at n and 4n: linear
  // code grows about 4 times, while the quadratic readers these cases caught grew 3.8 to 3.9 times
  // per doubling, about 15 times here (NS-530 slice 1 reviews). A ratio, not a wall-clock limit:
  // CI's runners were about 20 times slower than a quiet machine. JavaScript can't count a regex's
  // backtracking steps, which is the cost these cases guard, so the test times it. To keep a busy
  // shared runner from skewing one size, the two sizes are timed in turn, seven rounds, and each
  // keeps its fastest run (a run that met contention or a garbage collection only gets slower).
  // Comparing n with 2n failed 2 runs in 20 under full CPU load; three rounds back to back failed
  // once on CI (NS-530 follow-up). Sizes keep each tag under the 8 KB cap, so a quadratic reader
  // would still show.
  const LINEAR = 8;
  const BUDGET_MS = 30_000;
  const ROUNDS = 7;
  const timed = (html: string): number => {
    const started = performance.now();
    auditSiteHtml(URL_, html);
    return performance.now() - started;
  };
  const growth = (build: (n: number) => string, n: number): number => {
    const small = build(n);
    const large = build(4 * n);
    // One untimed run of each first, so neither size is timed on code the other warmed up.
    auditSiteHtml(URL_, small);
    auditSiteHtml(URL_, large);
    let bestSmall = Number.POSITIVE_INFINITY;
    let bestLarge = Number.POSITIVE_INFINITY;
    for (let round = 0; round < ROUNDS; round++) {
      bestSmall = Math.min(bestSmall, timed(small));
      bestLarge = Math.min(bestLarge, timed(large));
    }
    return bestLarge / Math.max(bestSmall, 1);
  };

  it(
    "reads a page of unclosed links in time in line with its size",
    () => {
      expect(growth((n) => `<title>t</title>${"<a href=x>".repeat(n)}`, 25_000)).toBeLessThan(
        LINEAR,
      );
    },
    BUDGET_MS,
  );

  it(
    "reads tags with long unbroken attribute names in time in line with their length",
    () => {
      const page = (n: number) => `<meta ${"a".repeat(n)}><a ${"a".repeat(n)}>`.repeat(1_200);
      expect(growth(page, 1_500)).toBeLessThan(LINEAR);
    },
    BUDGET_MS,
  );

  it(
    "reads tags full of spaces ending in a stray quote in time in line with their length",
    () => {
      const page = (n: number) => `<meta${" ".repeat(n)}"><a${" ".repeat(n)}=>`.repeat(400);
      expect(growth(page, 1_500)).toBeLessThan(LINEAR);
    },
    BUDGET_MS,
  );

  it("never reads past 8 KB of one tag, so a description named after it reads as missing", () => {
    const long = `<meta ${"x".repeat(9_000)} name="description" content="Engineer">`;
    const html = FULL.replace(
      '<meta name="description" content="Backend engineer who builds payment systems.">',
      long,
    );
    expect(codes(URL_, html)).toEqual(["site_no_description"]);
  });
});
