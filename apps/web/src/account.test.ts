import { describe, expect, it } from "vitest";
import {
  ACCOUNT_SHORTCUTS,
  answersSummary,
  CANT_READ,
  jobsSummary,
  presetSummary,
  resumeSummary,
  sendSummary,
} from "./account";
import { SETTINGS_GROUPS } from "./settings-index";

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
    ]).toEqual(["I approve each one", "Your own mix", CANT_READ]);
  });

  it("says whether a rule sends for Paul and how many get ready, in one line (#574)", () => {
    const rule = { minFit: 80, allowHighConfidenceAnswers: false, maxFreeTextWords: 0 };
    const cap = { key: "queue_daily_cap", kind: "count" as const, value: 10, min: 1, max: 25 };
    const feats = { features: [{ ...cap, setByYou: true }] };
    expect([
      sendSummary({ on: false, rule: null, otherRules: 0 }, feats),
      sendSummary({ on: true, rule: { ...rule, maxPerDay: 5 }, otherRules: 0 }, feats),
      sendSummary({ on: true, rule: { ...rule, maxPerDay: null }, otherRules: 0 }, null),
      sendSummary(null, feats),
      sendSummary(null, { features: [] }),
    ]).toEqual([
      "Strong matches rule off. Other rules may still send. Gets up to 10 ready a day.",
      "Strong matches rule sends up to 5 a day. Gets up to 10 ready a day. Open it to turn it off.",
      "Strong matches rule on. Open it to turn it off.",
      "Gets up to 10 ready a day.",
      CANT_READ,
    ]);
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

  it("links the four shortcuts directly to their forms in task order", () => {
    expect(ACCOUNT_SHORTCUTS.map((row) => row.href)).toEqual([
      "/settings/resume",
      "/settings/jobs",
      "/settings/answers",
      "/settings/features",
    ]);
    const pages = SETTINGS_GROUPS.flatMap((group) => group.pages.map((page) => page.href));
    for (const shortcut of ACCOUNT_SHORTCUTS) expect(pages).toContain(shortcut.href);
  });

  it("distinguishes saved work eligibility from other answers and unknown reads", () => {
    expect([answersSummary(true), answersSummary(false), answersSummary(null)]).toEqual([
      "Work and visa answers saved",
      "Add work and visa answers",
      CANT_READ,
    ]);
  });
});

describe("one meaning per word (NS-432)", () => {
  it("calls the sending rule's row Sending without asking, never Sending applications", () => {
    const rows = SETTINGS_GROUPS.find((group) => group.key === "automation")?.pages;
    expect(rows?.find((r) => r.href === "/settings/send-for-me")?.title).toBe(
      "Sending without asking",
    );
  });
});
