import { describe, expect, it } from "vitest";
import {
  answerSaveWords,
  answersFor,
  FIELDS,
  MAIN_QUESTIONS,
  OTHER_QUESTIONS,
  valueWords,
} from "./answers";

// "Answers for application forms" (NS-298 slice 4): each question in words and every answer.
// Synthetic answers only.

describe("the questions (NS-298)", () => {
  it("asks every factual question once, the two every form asks first", () => {
    const all = [...MAIN_QUESTIONS, ...OTHER_QUESTIONS].map((q) => q.field);
    expect([all.slice(0, 2), [...all].sort(), new Set(all).size]).toEqual([
      ["work_authorization", "needs_sponsorship"],
      [...FIELDS].sort(),
      FIELDS.length,
    ]);
  });

  it("asks for a country, skill or company exactly where the command does", () => {
    const keyed = [...MAIN_QUESTIONS, ...OTHER_QUESTIONS]
      .filter((q) => q.keyedBy)
      .map((q) => q.field)
      .sort();
    expect(keyed).toEqual(["previously_employed", "work_authorization", "years_of_experience"]);
  });
});

describe("valueWords (NS-298)", () => {
  it("shows a stored answer in words", () => {
    expect([
      valueWords("yes_no", "yes"),
      valueWords("arrangement", "onsite"),
      valueWords("years", "1"),
      valueWords("years", "7"),
      valueWords("text", "Berlin"),
    ]).toEqual(["Yes", "In the office", "1 year", "7 years", "Berlin"]);
  });
});

describe("answersFor (NS-298)", () => {
  it("keeps one question's answers only", () => {
    const answers = [
      { field: "work_authorization" as const, qualifier: "Germany", value: "yes" },
      { field: "needs_sponsorship" as const, qualifier: "", value: "no" },
    ];
    expect(answersFor(answers, "work_authorization")).toEqual([answers[0]]);
  });
});

describe("answerSaveWords (NS-298)", () => {
  it("says it saved, or that nothing changed", () => {
    expect([answerSaveWords(200, { saved: true }), answerSaveWords(200, { saved: false })]).toEqual(
      ["Saved.", "Nothing changed: that answer was already saved."],
    );
  });

  it("says what to fix for each check, never the code", () => {
    expect([
      answerSaveWords(400, { error: "invalid:not_whole_years" }),
      answerSaveWords(400, { error: "invalid:not_https_url" }),
      answerSaveWords(400, { error: "invalid:qualifier" }, "Country"),
    ]).toEqual([
      "Not saved. Type a whole number of years, from 0 to 60.",
      "Not saved. Paste a link that starts with https://.",
      "Not saved: fill in the country, up to 100 characters.",
    ]);
  });

  it("says check the answer for a code it doesn't know, never showing it", () => {
    expect(answerSaveWords(400, { error: "invalid:something_new" })).toBe(
      "Not saved: check the answer.",
    );
  });

  it("asks to sign in again on 401, and to try later otherwise", () => {
    expect([answerSaveWords(401, {}), answerSaveWords(503, {})]).toEqual([
      "Not saved: sign in again.",
      "Not saved. Try again in a moment.",
    ]);
  });
});
