import { describe, expect, it } from "vitest";
import {
  CardViewBody,
  cardLines,
  PREVIEWS_STAY,
  previewResult,
  publishOpensWords,
  publishResult,
} from "./career-dna-share";

// The share card's words (NS-525). Synthetic data: an invented employer.

const FOOTER =
  "Evidence-based: built from the work history, projects and stories in this person's profile, scored by a fixed rubric.";
const base = {
  archetype: "The Builder",
  dimensions: [{ name: "Engineering", band: "high" as const }],
  builtOn: "2026-12-01",
  choices: { employers: false, role_years: false, figures: false },
  footer: FOOTER,
};

describe("the share card's lines (NS-525)", () => {
  it("shows a card with every choice off as its label, bands, day and footer only", () => {
    expect(cardLines(base)).toEqual([
      "The Builder",
      "Engineering: High",
      "Report from Dec 1, 2026.",
      FOOTER,
    ]);
  });

  it("shows the figures, employers and years Paul turned on", () => {
    const view = {
      ...base,
      dimensions: [{ name: "Engineering", band: "medium" as const, points: 20, evidence: 5 }],
      roles: [{ employer: "Globex", from: "2021", to: "now" }, { employer: "Initech" }],
      choices: { employers: true, role_years: true, figures: true },
    };
    expect(cardLines(view).slice(1, 4)).toEqual([
      "Engineering: Medium (20 points, 5 pieces of evidence)",
      "Globex, 2021 to now",
      "Initech",
    ]);
  });

  it("names a card with no archetype plainly", () => {
    expect(cardLines({ ...base, archetype: null })[0]).toBe("Career DNA");
  });

  it("reads the API's answer and refuses one without a view", () => {
    expect([
      CardViewBody.safeParse({ view: base }).success,
      CardViewBody.safeParse({ view: null }).success,
    ]).toEqual([true, false]);
  });
});

describe("Publish's answer (NS-525)", () => {
  const BASE = "http://127.0.0.1:3200";
  const KEY = "T".repeat(43);

  it("shows the link once for a fresh publish", () => {
    expect(publishResult(BASE, { outcome: "published", token: KEY })).toEqual({
      link: `${BASE}/p/${KEY}`,
    });
  });

  it("never builds a link from a token of the wrong shape", () => {
    expect("link" in publishResult(BASE, { outcome: "published", token: "../approvals" })).toBe(
      false,
    );
  });

  it("says a replay of a card taken down since is down, and a live one is live", () => {
    expect([
      publishResult(BASE, { outcome: "already_revoked", token: null }),
      publishResult(BASE, { outcome: "already_published", token: null }),
    ]).toEqual([
      { message: "This card was published and taken down since. Ask to share it again." },
      { message: "Your card is already live. Take it down and share it again for a new link." },
    ]);
  });

  it("says that chat apps keep their previews after the card comes down (ADR-0081 item 8)", () => {
    expect(PREVIEWS_STAY).toContain("stays there even after you take the card down");
  });

  it("says when Publish opens, and nothing for a time it can't read", () => {
    expect([
      publishOpensWords("2026-12-18T12:02:00.000Z")?.startsWith("You can publish it at "),
      publishOpensWords("not a time"),
    ]).toEqual([true, null]);
  });
});

describe("To approve's card preview read (NS-525)", () => {
  const view = {
    archetype: null,
    dimensions: [{ name: "Engineering", band: "low" }],
    builtOn: "2026-12-01",
    choices: { employers: false, role_years: false, figures: false },
    footer: "x",
  };

  it("gives the stored card only for a good answer", () => {
    expect([
      "view" in previewResult(200, { view }),
      previewResult(404, null),
      previewResult(200, { view: { ...view, dimensions: [] } }),
      previewResult(500, { view }),
    ]).toEqual([
      true,
      { error: "No card is stored for this request. Turn it down to clear it." },
      { error: "The card couldn't be read. Try again." },
      { error: "The card couldn't be read. Try again." },
    ]);
  });
});
