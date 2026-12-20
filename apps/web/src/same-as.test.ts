import { describe, expect, it } from "vitest";
import type { FootprintRow } from "./footprint";
import { sameAsSnippet } from "./same-as";

// sameAs structured data for the candidate's own website (NS-560). Invented links only.
const row = (site: string, status: FootprintRow["status"], link: string | null): FootprintRow => ({
  site,
  status,
  link,
  setAndForget: false,
  priority: 1,
});
const SITE = row("personal_site", "exists", "https://dev.example.com");
const GITHUB = row("github", "optimized", "https://github.com/example-dev");
const LINKEDIN = row("linkedin", "exists", "https://www.linkedin.com/in/example-dev");
const NAME = { firstName: "Alex", lastName: "Example" };

// The JSON inside the script tag, parsed back.
function data(snippet: string): unknown {
  const json = snippet
    .replace('<script type="application/ld+json">\n', "")
    .replace("\n</script>", "");
  return JSON.parse(json);
}

describe("sameAsSnippet", () => {
  it("links your profiles from your own website, in the checklist's order", () => {
    const result = sameAsSnippet([LINKEDIN, GITHUB, SITE], NAME);
    expect(result.ok ? data(result.snippet) : result).toEqual({
      "@context": "https://schema.org",
      "@type": "Person",
      name: "Alex Example",
      url: "https://dev.example.com/",
      sameAs: ["https://www.linkedin.com/in/example-dev", "https://github.com/example-dev"],
    });
  });

  it("wraps the data in one script tag to paste", () => {
    const result = sameAsSnippet([GITHUB, SITE], NAME);
    expect(
      result.ok
        ? [
            result.snippet.startsWith('<script type="application/ld+json">\n'),
            result.snippet.endsWith("\n</script>"),
          ]
        : null,
    ).toEqual([true, true]);
  });

  it("leaves out a missing site, a link that isn't https and a site it has no words for", () => {
    const result = sameAsSnippet(
      [
        row("linkedin", "missing", "https://www.linkedin.com/in/example-dev"),
        row("dice", "exists", "http://www.dice.com/example"),
        row("a_new_site", "exists", "https://new.example.com"),
        GITHUB,
        SITE,
      ],
      NAME,
    );
    expect(result.ok ? (data(result.snippet) as { sameAs: string[] }).sameAs : result).toEqual([
      "https://github.com/example-dev",
    ]);
  });

  it("asks for your own website first when it isn't saved", () => {
    expect(sameAsSnippet([GITHUB, LINKEDIN], NAME)).toEqual({ ok: false, reason: "no_site" });
  });

  it("asks for another profile when your website is the only link", () => {
    expect(sameAsSnippet([SITE], NAME)).toEqual({ ok: false, reason: "no_profiles" });
  });

  it("leaves the name out when it isn't saved or isn't plain text", () => {
    const none = sameAsSnippet([GITHUB, SITE], null);
    const hidden = sameAsSnippet([GITHUB, SITE], { firstName: "Al\u0007ex", lastName: "Example" });
    const long = sameAsSnippet([GITHUB, SITE], { firstName: "a".repeat(101), lastName: "Example" });
    expect(
      [none, hidden, long].map((r) => (r.ok ? "name" in (data(r.snippet) as object) : r)),
    ).toEqual([false, false, false]);
  });

  it("escapes a link so it can never close the script tag on your site", () => {
    const tricky = row("personal_site", "exists", "https://dev.example.com/</script><b>x");
    const result = sameAsSnippet([GITHUB, tricky], NAME);
    expect(
      result.ok
        ? [
            result.snippet.split("</script>").length,
            result.snippet.includes("<b>"),
            (data(result.snippet) as { url: string }).url,
          ]
        : result,
    ).toEqual([2, false, "https://dev.example.com/%3C/script%3E%3Cb%3Ex"]);
  });

  it("escapes a name and a link's characters so nothing can end the script tag, and reads back the same", () => {
    const name = { firstName: "Al</script><b>", lastName: "Ex\u2028ample" };
    const site = row("personal_site", "exists", "https://dev.example.com/?a=1&b=2");
    const result = sameAsSnippet([GITHUB, site], name);
    expect(
      result.ok
        ? [
            result.snippet.split("</script>").length,
            result.snippet.includes("<b>"),
            result.snippet.includes("&"),
            result.snippet.includes("\u2028"),
            data(result.snippet),
          ]
        : result,
    ).toEqual([
      2,
      false,
      false,
      false,
      {
        "@context": "https://schema.org",
        "@type": "Person",
        name: "Al</script><b> Ex\u2028ample",
        url: "https://dev.example.com/?a=1&b=2",
        sameAs: ["https://github.com/example-dev"],
      },
    ]);
  });
});
