import { describe, expect, it } from "vitest";
import {
  type FootprintRow,
  knownRows,
  nextStep,
  SITE_WORDS,
  saveWords,
  summaryLine,
} from "./footprint";
import { REACH_FAILED } from "./plain-words";

const row = (site: string, status: FootprintRow["status"]): FootprintRow => ({
  site,
  status,
  link: status === "missing" ? null : `https://example.com/${site}`,
  setAndForget: false,
  priority: 1,
});

describe("knownRows", () => {
  it("leaves out a site the page has no words for, keeping the API's order", () => {
    const rows = [
      row("github", "exists"),
      row("a_new_site", "missing"),
      row("linkedin", "missing"),
    ];
    expect(knownRows(rows).map((r) => r.site)).toEqual(["github", "linkedin"]);
  });

  it("never takes a name from an object's built-in keys", () => {
    expect(knownRows([row("constructor", "missing")])).toEqual([]);
  });
});

describe("summaryLine", () => {
  it("counts every profile you have, up to date or not", () => {
    const rows = [row("linkedin", "optimized"), row("github", "exists"), row("dice", "missing")];
    expect(summaryLine(rows)).toBe("2 of 3 set up.");
  });
});

describe("nextStep", () => {
  it("names the first site you don't have yet", () => {
    const rows = [row("linkedin", "optimized"), row("github", "missing"), row("dice", "missing")];
    expect(nextStep(rows)).toBe("Next: GitHub.");
  });

  it("skips a set-once site and names the next one worth keeping up", () => {
    const rows = [
      row("linkedin", "optimized"),
      { ...row("wellfound", "missing"), setAndForget: true },
      row("blog", "missing"),
    ];
    expect(nextStep(rows)).toBe("Next: A blog (dev.to, Hashnode or Medium).");
  });

  it("says nothing once every site is set up", () => {
    expect(nextStep([row("linkedin", "exists")])).toBe(null);
  });
});

describe("saveWords", () => {
  it("says it was saved", () => {
    expect(saveWords(200, { saved: true })).toBe("Saved.");
  });

  it("says nothing changed when it was already saved", () => {
    expect(saveWords(200, { saved: false })).toBe("Nothing changed. It was already saved.");
  });

  it("words a link on the wrong site without showing the code", () => {
    expect(saveWords(400, { error: "invalid:link_host" })).toBe(
      "That link isn't on this site. Copy the link from your profile page.",
    );
  });

  it("words a refusal it doesn't know in general terms", () => {
    expect(saveWords(400, { error: "invalid:something_new" })).toBe(
      "That couldn't be saved. Check the link and try again.",
    );
  });

  it("says Northstar couldn't be reached on a server error", () => {
    expect(saveWords(503, { error: "unavailable" })).toBe(REACH_FAILED);
  });
});

describe("the site words", () => {
  it("gives every sample link as https", () => {
    const bad = Object.entries(SITE_WORDS).filter(([, w]) => !w.example.startsWith("https://"));
    expect(bad).toEqual([]);
  });
});
