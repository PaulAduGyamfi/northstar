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

  it.each([
    "Will you require visa sponsorship now or in the future?",
    "Will you now or in the future require visa sponsorship?",
    "Do you need sponsorship?",
    "Will you now, or in the future, require visa sponsorship to work in the country that you are residing in?",
    "Do you require sponsorship by an employer for your right to work in your current location?",
  ])("answers %s when every stored country and period agrees", (q) => {
    const later = { ...future, value: "no" };
    const canada = { ...now, qualifier: "Canada" };
    expect(result(q, [now, later, canada])).toEqual(["No", now, true]);
  });
  it("leaves a no-country sponsorship question to a person when stored answers differ or one period is missing", () => {
    const q = "Will you require visa sponsorship now or in the future?";
    expect([
      result(q, [now, future]),
      result(q, [now]),
      result(q, [now, { ...future, value: "no" }, { ...now, qualifier: "Canada", value: "yes" }]),
      result("Will your spouse require visa sponsorship now or in the future?", [
        now,
        { ...future, value: "no" },
      ]),
    ]).toEqual([null, null, null, null]);
  });

  it("never gives the older general answer to a question about where the person lives", () => {
    const q =
      "Do you require sponsorship by an employer for your right to work in your current location?";
    expect([result(q, [legacy]), result(q, [now, future])]).toEqual([null, null]);
  });

  it("answers work authorization for the country the person lives in only when every stored country agrees", () => {
    const q = "Are you legally authorized to work in the country you reside in?";
    const us = authorization("United States");
    expect([
      result(q, [us]),
      result(q, [us, authorization("Canada", "no")]),
      result(q, []),
      result("Is your spouse authorized to work in the country you reside in?", [us]),
    ]).toEqual([["Yes", us, true], null, null, null]);
  });

  it("never answers for the job's own country from stored answers: the job may be anywhere", () => {
    const us = authorization("United States");
    expect([
      result("Are you legally authorized to work in the country where this position is located?", [
        us,
      ]),
      result(
        "Will you now or in the future require sponsorship for employment visa status to work in the country where this position is located?",
        [now, { ...future, value: "no" }],
      ),
      result("Are you authorized to work in the country in which you are applying?", [us]),
    ]).toEqual([null, null, null]);
  });

  it.each(["Your Location", "Your current location"])(
    "answers %s from the stored current location",
    (q) => {
      const home = { field: "current_location", qualifier: "", value: "Springfield, IL" };
      expect(answerFactual(q, [home])).toMatchObject({
        status: "answered",
        answer: "Springfield, IL",
      });
    },
  );

  const either = "Do you now, or will you in the future, require employment visa sponsorship";
  const no = { ...future, value: "no" };
  it.each([
    `${either} to work in the United States? (For example, H-1B, H-1B1, E-3, etc.)`,
    `${either} to work in the United States? (e.g., H-1B, etc.) *`,
    `${either} to work in the US (e.g. H-1B visa or L-1A status)`,
    `${either} to work in the U.S.? (such as H1B, O-1 and L-1)`,
  ])("reads both saved answers when the examples are visas an employer asks for: %s", (q) => {
    expect(result(q, [now, no])).toEqual(["No", no, true]);
    expect(result(q, [now, future])).toEqual(["Yes", future, true]);
    // One of the two times alone never answers for both, nor does the old general answer.
    expect(result(q, [legacy, now])).toBeNull();
    expect(result(q, [legacy])).toBeNull();
  });
  it.each([
    `${either} to work in the United States? (For example, F-1, CPT/OPT, J-1, H-1B, TN, etc.)`,
    `${either} to work in the United States? (e.g., H-1B, STEM OPT)`,
    `${either} to work in the United States? (e.g., TN status)`,
  ])("fills a yes but leaves a no to a person when another status counts: %s", (q) => {
    expect(result(q, [now, future])).toEqual(["Yes", future, true]);
    expect(answerFactual(q, [now, no])).toMatchObject({
      status: "unanswered",
      reason: "not_factual",
    });
  });
  it.each(["Canada", "the United Kingdom"])(
    "leaves US visa examples beside %s to a person, whatever is saved for it",
    (place) => {
      const qualifier = place.replace("the ", "");
      for (const value of ["yes", "no"]) {
        const saved = [
          { ...now, qualifier, value },
          { ...future, qualifier, value },
        ];
        const q = `${either} to work in ${place}?`;
        // The same question without the examples is still answered, so only they change it.
        expect(result(q, saved)?.[0]).toBe(value === "yes" ? "Yes" : "No");
        expect(result(`${q} (e.g., H-1B)`, [...saved, now, no])).toBeNull();
        expect(result(`${q} (e.g., H-1B, TN)`, [...saved, now, future])).toBeNull();
      }
    },
  );
  it.each([
    `${either} to work in the US? (For example, a green card)`,
    `${either} to work in the US? (For example, H-1B, or for your spouse)`,
    `${either} to work in the US? (e.g., H-1B transfers)`,
    `${either} to work in the US? (e.g., H-4)`,
    `${either} to work in the US? (e.g., not H-1B)`,
    `${either} to work in the US? (e.g., \u041d-1B)`,
    `${either} to work in the US? (e.g., H-\u200b1B)`,
    `${either} to work in the US? (e.g., H-1B) (e.g., E-3)`,
    `${either} to work in the US? (including H-1B)`,
    `${either} to work in the US? (e.g., H-1B) Explain.`,
    `${either}? (e.g., H-1B)`,
    "Do you currently need visa sponsorship to work in the US? (e.g., H-1B)",
    "Will you require visa sponsorship to work in the US in the future? (e.g., H-1B)",
    "Will you require visa sponsorship to work in the US? (e.g., H-1B)",
    "Are you authorized to work in the US? (e.g., H-1B)",
  ])("leaves a question whose brackets may change it to a person: %s", (q) => {
    for (const last of [no, future]) expect(result(q, [now, last, authorization("US")])).toBeNull();
  });
});

describe("the phone's country box", () => {
  const settings = [
    { field: "phone_country" as const, qualifier: "", value: "United States" },
    { field: "current_location" as const, qualifier: "", value: "Example, Ohio, United States" },
  ];

  it("is answered from the stored phone country for the box's own wording", () => {
    expect(answerFactual("Phone country", settings)).toMatchObject({
      status: "answered",
      answer: "United States",
      setting: { field: "phone_country" },
    });
  });

  it.each(["Country", "Country of residence", "Which country do you live in?", "Phone"])(
    "never answers %s with the phone's country",
    (label) => {
      const got = answerFactual(label, settings);
      expect(got.status === "answered" && got.setting.field === "phone_country").toBe(false);
    },
  );

  it("waits for the stored answer when there is none", () => {
    expect(answerFactual("Phone country", [])).toMatchObject({
      status: "unanswered",
      reason: "no_setting",
    });
  });
});
