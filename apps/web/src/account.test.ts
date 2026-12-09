import { describe, expect, it } from "vitest";
import {
  AGENT_PAGES,
  CANT_READ,
  jobsSummary,
  limitSummary,
  otherSettings,
  presetSummary,
  resumeSummary,
  sendSummary,
} from "./account";

// Account's row summaries (NS-366). Synthetic values only.

const prefs = (titles: string[], set = true) => ({
  set,
  values: {
    titles,
    seniority: [],
    locations: [],
    remote: [],
    dealbreakers: [],
    compFloor: null,
    compTarget: null,
    currency: "USD",
  },
});

describe("Account's rows", () => {
  it("names the preset in use, or Paul's own mix for anything else", () => {
    expect([
      presetSummary({ features: [], preset: "assisted" }),
      presetSummary({ features: [], preset: "custom" }),
      presetSummary(null),
    ]).toEqual(["Assisted apply", "Your own mix", CANT_READ]);
  });

  it("says whether a rule sends for Paul, with its daily limit", () => {
    const rule = { minFit: 80, allowHighConfidenceAnswers: false, maxFreeTextWords: 0 };
    expect([
      sendSummary({ on: false, rule: null, otherRules: 0 }),
      sendSummary({ on: true, rule: { ...rule, maxPerDay: 5 }, otherRules: 0 }),
      sendSummary({ on: true, rule: { ...rule, maxPerDay: null }, otherRules: 0 }),
    ]).toEqual(["Off: each one waits for your OK", "On, up to 5 a day", "On"]);
  });

  it("names the first two job titles and counts the rest", () => {
    expect([
      jobsSummary(prefs(["Backend Engineer"])),
      jobsSummary(prefs(["Backend Engineer", "Platform Engineer", "SRE", "Data Engineer"])),
      jobsSummary(prefs([], false)),
    ]).toEqual([
      "Backend Engineer",
      "Backend Engineer, Platform Engineer and 2 more",
      "Not set yet",
    ]);
  });

  it("says whether a resume is added, and never guesses when it can't tell", () => {
    expect([resumeSummary(true), resumeSummary(false), resumeSummary(null)]).toEqual([
      "Added",
      "Not added yet",
      CANT_READ,
    ]);
  });

  it("reads the daily limit from the setting itself", () => {
    const cap = { key: "queue_daily_cap", kind: "count" as const, value: 5, min: 1, max: 25 };
    expect([
      limitSummary({ features: [{ ...cap, setByYou: true }] }),
      limitSummary({ features: [] }),
    ]).toEqual(["Up to 5 new a day", CANT_READ]);
  });

  it("lists the rest of Settings without the pages the agent rows open", () => {
    const hrefs = otherSettings().flatMap((g) => g.pages.map((p) => p.href));
    expect(hrefs.filter((h) => (AGENT_PAGES as readonly string[]).includes(h))).toEqual([]);
  });
});
