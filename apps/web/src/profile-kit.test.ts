import { describe, expect, it } from "vitest";
import type { FootprintRow } from "./footprint";
import { fitLines, linksBlock } from "./profile-kit";

const row = (site: string, status: FootprintRow["status"], link: string | null): FootprintRow => ({
  site,
  status,
  link,
  setAndForget: false,
  priority: 1,
});

describe("fitLines", () => {
  it("names every site the headline fits on in one line", () => {
    expect(
      fitLines([
        { site: "linkedin", limit: 220, fits: true },
        { site: "github", limit: 160, fits: true },
        { site: "bluesky", limit: 256, fits: true },
      ]),
    ).toEqual(["Fits on LinkedIn, GitHub and Bluesky."]);
  });

  it("says a site is too long for it, with its limit, instead of cutting the headline", () => {
    expect(
      fitLines([
        { site: "linkedin", limit: 220, fits: true },
        { site: "x", limit: 160, fits: false },
      ]),
    ).toEqual([
      "Fits on LinkedIn.",
      "Too long for X (160 characters). Write a shorter line there.",
    ]);
  });

  it("leaves out a site it has no name for", () => {
    expect(fitLines([{ site: "constructor", limit: 10, fits: true }])).toEqual([]);
  });
});

describe("linksBlock", () => {
  it("lists each profile you have by name, in the checklist's order, never a missing one", () => {
    expect(
      linksBlock([
        row("linkedin", "optimized", "https://www.linkedin.com/in/example-dev"),
        row("github", "missing", "https://github.com/example-dev"),
        row("personal_site", "exists", "https://dev.example.com"),
      ]),
    ).toBe(
      "LinkedIn: https://www.linkedin.com/in/example-dev\nYour own website: https://dev.example.com/",
    );
  });

  it("leaves out a link that isn't https and a site it has no words for", () => {
    expect(
      linksBlock([
        row("github", "exists", "javascript:alert(1)"),
        row("a_new_site", "exists", "https://new.example.com"),
      ]),
    ).toBe("");
  });
});
