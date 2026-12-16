import { describe, expect, it } from "vitest";
import { countryKey, countryQuestion, isWorkCountry } from "./country-eligibility.js";
import {
  answerFactual,
  knownWording,
  parseSettingValue,
  QUALIFIED_FIELDS,
  type Setting,
} from "./factual-answer.js";

const authorization = (qualifier: string, value = "yes") => ({
  field: "work_authorization",
  qualifier,
  value,
});
const now = { field: "needs_sponsorship_now", qualifier: "United States", value: "no" };
const future = { field: "needs_sponsorship_future", qualifier: "US", value: "yes" };
const legacy = { field: "needs_sponsorship", qualifier: "", value: "no" };
const combined =
  "Will you now (or in the future) require visa sponsorship in order to work in the US?";
const result = (label: string, settings: Setting[]) => {
  const read = answerFactual(label, settings);
  if (read.status !== "answered") return null;
  return [
    read.answer,
    read.setting,
    knownWording(label, read.canonical.id, "", read.setting.qualifier),
  ];
};

describe("country-specific work eligibility", () => {
  it.each([
    "Will you now or in the future require visa sponsorship?",
    "Do you need sponsorship?",
    "Will you require sponsorship?",
  ])("keeps an unqualified legacy answer for %s", (q) => {
    expect(result(q, [legacy])).toEqual(["No", legacy, true]);
  });
  it.each([
    combined,
    "Will you require sponsorship in Canada in the future?",
    "Do you require visa sponsorship in Canada?",
    "Will you require visa sponsorship in the future?",
    "Do you currently require sponsorship?",
    "Do you need sponsorship in the country where this role is based?",
  ])("does not broaden a legacy answer to cover %s", (q) => {
    expect(result(q, [legacy])).toBeNull();
    expect(knownWording(q, "sponsorship", "")).toBe(false);
  });

  it.each([
    "u.s.",
    "USA",
    "united states of America",
    "United Kingdom",
    "U.K.",
    "Ghana",
    "Canada",
    "France",
    "Mexico",
    "India",
    "Japan",
    "New Zealand",
    "Australia",
    "Singapore",
  ])("allows a saved country %s", (country) => {
    expect(isWorkCountry(country)).toBe(true);
  });
  it.each([
    "CA",
    "Canada and Mexico",
    "Paris",
    "Any",
    "the country of the role",
    "Europe",
    "US/UK",
    "U\u200bS",
  ])("refuses %s as a country", (country) => {
    expect(isWorkCountry(country)).toBe(false);
  });

  it.each([
    "the country where this job is based",
    "Toronto",
    "the previously selected location",
    "California",
    "the United States or Canada",
    "Canada permanently",
  ])("does not turn %s into an offer to remember a country answer", (where) => {
    expect(countryQuestion(`Are you legally authorized to work in ${where}?`)).toBeNull();
  });
  it("recognizes only one period on a time-specific country prompt", () => {
    expect(countryQuestion("Do you currently need visa sponsorship in the US?")).toEqual({
      field: "needs_sponsorship",
      country: "united states",
      period: "now",
    });
  });

  it.each(["US", "U.S.", "USA", "U.S.A.", "United States of America"])(
    "matches %s to the original setting in both assembly and policy review",
    (country) => {
      const setting = authorization("United States");
      expect(
        result(`Are you legally work authorized to work in the ${country}?`, [setting]),
      ).toEqual(["Yes", setting, true]);
    },
  );
  it("recognizes an alias in the saved qualifier", () => {
    const setting = authorization("U.K.");
    expect(result("Are you eligible to work in the United Kingdom?", [setting])).toEqual([
      "Yes",
      setting,
      true,
    ]);
  });
  it("requires exact scope when the candidate profile has conflicting aliases", () => {
    const q = "Are you currently authorized to work in the U.S.?";
    expect(result(q, [authorization("United States"), authorization("US", "no")])).toBeNull();
  });
  it.each([
    "Are you eligible to work in us?",
    "Are you eligible to work in the US or Canada?",
    "Are you eligible to work in the country other than the US?",
    "Are you eligible to work for us?",
    "Are you not eligible to work in the US?",
    "Are you a citizen of the US?",
    "Are you authorized to work in the US without sponsorship?",
    "Is your spouse authorized to work in the US?",
    "Are you authorised to work in the US permanently?",
  ])("does not infer rights from %s", (q) => {
    expect(result(q, [authorization("US")])).toBeNull();
  });
  it("retains unknown country names and ambiguous abbreviations", () => {
    expect(["CA", "Canada", "Spain", "UK"].map(countryKey)).toEqual([
      "ca",
      "canada",
      "spain",
      "united kingdom",
    ]);
  });
  it.each(["needs_sponsorship_now", "needs_sponsorship_future"] as const)(
    "requires a country and explicit yes/no for %s",
    (field) => {
      expect([QUALIFIED_FIELDS.has(field), parseSettingValue(field, "maybe")]).toEqual([
        true,
        { ok: false, error: "not_yes_no" },
      ]);
    },
  );
  it("keeps present and future needs distinct while using both for an inclusive question", () => {
    const settings = [legacy, now, future];
    expect([
      result("Do you currently need sponsorship to work in the US?", settings),
      result("Will you require sponsorship to work in the United States in the future?", settings),
      result(
        "Will you require immigration sponsorship at any point in the future to maintain authorization to work in the United States?",
        settings,
      ),
      result(combined, settings),
    ]).toEqual([
      ["No", now, true],
      ["Yes", future, true],
      ["Yes", future, true],
      ["Yes", future, true],
    ]);
  });
  it.each([
    ["yes", "no", "Yes"],
    ["no", "no", "No"],
    ["yes", "yes", "Yes"],
  ])("combines %s now and %s later", (a, b, expected) => {
    const read = answerFactual(combined, [
      { ...now, value: a },
      { ...future, value: b },
    ]);
    expect(read).toMatchObject({ status: "answered", answer: expected });
  });
  it("never fills a partial, wrong-country or unclear period using the old general answer", () => {
    expect([
      result(combined, [legacy, now]),
      result(combined, [legacy, now, { ...future, qualifier: "Canada" }]),
      result("Will you require visa sponsorship?", [legacy, now, future]),
      result("Will you require visa sponsorship to work in the US?", [legacy, now, future]),
      result("Will you now and in the future require visa sponsorship to work in the US?", [
        legacy,
        now,
        future,
      ]),
    ]).toEqual([null, null, null, null, null]);
  });
});
