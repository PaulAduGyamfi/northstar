import { describe, expect, it } from "vitest";
import {
  initialJobForm,
  type JobPreferences,
  jobBody,
  jobFixLines,
  jobSaveWords,
} from "./job-settings";
import { SETTINGS_LINKS } from "./settings-index";

// "What jobs you want" and the Settings index (NS-298 slice 2): the form's start, the body it
// sends, and every answer in plain words. Synthetic preferences only.

const VALUES: JobPreferences = {
  titles: ["Backend Engineer", "Platform Engineer"],
  seniority: ["Senior"],
  locations: [],
  remote: ["remote"],
  dealbreakers: [],
  compFloor: 90000,
  compTarget: null,
  currency: "USD",
};

describe("initialJobForm (NS-298)", () => {
  it("puts each list one item per line, and an empty pay as an empty box", () => {
    expect(initialJobForm(VALUES)).toEqual({
      titles: "Backend Engineer\nPlatform Engineer",
      seniority: "Senior",
      locations: "",
      remote: ["remote"],
      dealbreakers: "",
      compFloor: "90000",
      compTarget: "",
      currency: "USD",
    });
  });
});

describe("jobBody (NS-298)", () => {
  it("sends one item per non-empty line, trimmed", () => {
    const form = { ...initialJobForm(VALUES), titles: "  Backend Engineer \n\n Data Engineer\n" };
    expect(JSON.parse(jobBody(form)).titles).toEqual(["Backend Engineer", "Data Engineer"]);
  });

  it("drops the spaces and separators people type in pay", () => {
    const form = { ...initialJobForm(VALUES), compFloor: "90,000", compTarget: "120 000" };
    const body = JSON.parse(jobBody(form));
    expect([body.compFloor, body.compTarget]).toEqual(["90000", "120000"]);
  });

  it("sends an empty pay as empty, which clears it", () => {
    expect(JSON.parse(jobBody(initialJobForm(VALUES))).compTarget).toBe("");
  });
});

describe("jobFixLines (NS-298)", () => {
  it("says what to fix for each refused field, in order", () => {
    expect(jobFixLines("invalid:currency,compTarget")).toEqual([
      "Currency: three letters, like USD or EUR.",
      "Pay you're aiming for: a whole number per year, like 120000, no lower than your lowest pay, or leave it empty.",
    ]);
  });

  it("leaves out a field it doesn't know, never showing it raw", () => {
    expect(jobFixLines("invalid:queueAt,titles")).toEqual([
      "Job titles: at most 50, each up to 100 characters.",
    ]);
  });
});

describe("jobSaveWords (NS-298)", () => {
  it("says how many jobs were checked again after a save", () => {
    expect([
      jobSaveWords(200, { saved: true, rescored: 12 }),
      jobSaveWords(200, { saved: true, rescored: 1 }),
    ]).toEqual([
      ["Saved. 12 jobs checked again against your new choices."],
      ["Saved. 1 job checked again against your new choices."],
    ]);
  });

  it("says jobs will be checked again later when scoring didn't run", () => {
    expect(jobSaveWords(200, { saved: true, rescored: null })).toEqual([
      "Saved. Your jobs will be checked again against it shortly.",
    ]);
  });

  it("says it was already saved", () => {
    expect(jobSaveWords(200, { saved: false, rescored: null })).toEqual(["Already saved."]);
  });

  it("lists what to fix on a refusal, and asks to sign in again or try later", () => {
    expect([
      jobSaveWords(400, { error: "invalid:remote" }),
      jobSaveWords(400, { error: "invalid_input" }),
      jobSaveWords(401, {}),
      jobSaveWords(503, {}),
    ]).toEqual([
      ["Not saved:", "Ways of working: choose from the three boxes."],
      ["Not saved: check each box."],
      ["Not saved: sign in again."],
      ["Not saved. Try again in a moment."],
    ]);
  });
});

describe("the Settings index (NS-298)", () => {
  it("lists each setup page once, under /settings/, with a plain line", () => {
    const hrefs = SETTINGS_LINKS.map((s) => s.href);
    expect([
      new Set(hrefs).size === hrefs.length,
      hrefs.every((h) => /^\/settings\/[a-z]+$/.test(h)),
      SETTINGS_LINKS.every((s) => s.line.endsWith(".")),
    ]).toEqual([true, true, true]);
  });

  it("names your contact details, your resume and what jobs you want, in that order", () => {
    expect(SETTINGS_LINKS.slice(0, 3).map((s) => s.title)).toEqual([
      "Your contact details",
      "Your resume",
      "What jobs you want",
    ]);
  });
});
