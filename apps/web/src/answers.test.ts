import { describe, expect, it } from "vitest";
import {
  AnswersBody,
  answerSaveWords,
  answersFor,
  changedAnswers,
  FIELDS,
  incompleteWords,
  MAIN_QUESTIONS,
  OTHER_QUESTIONS,
  type StoredAnswer,
  saveSummary,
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

describe("AnswersBody (NS-298)", () => {
  it("leaves out a field the page doesn't know yet, keeping the rest", () => {
    const body = AnswersBody.parse({
      answers: [
        { field: "a_field_added_later", qualifier: "", value: "x" },
        { field: "needs_sponsorship", qualifier: "", value: "no" },
      ],
    });
    expect(body.answers).toEqual([{ field: "needs_sponsorship", qualifier: "", value: "no" }]);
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

describe("changedAnswers (NS-314)", () => {
  const ALL = [...MAIN_QUESTIONS, ...OTHER_QUESTIONS];
  const STORED: StoredAnswer[] = [
    { field: "needs_sponsorship", qualifier: "", value: "no" },
    { field: "current_location", qualifier: "", value: "Springfield" },
    { field: "work_authorization", qualifier: "United States", value: "yes" },
  ];
  const d = (value: string, qualifier = "") => ({ value, qualifier });

  it("sends nothing when every answer is as saved or left blank", () => {
    expect(
      changedAnswers(
        ALL,
        { needs_sponsorship: d("no"), current_location: d(" Springfield "), notice_period: d("") },
        STORED,
      ),
    ).toEqual({ toSave: [], incomplete: [] });
  });

  it("sends a single answer that is new or differs from the saved one, trimmed", () => {
    expect(
      changedAnswers(ALL, { needs_sponsorship: d("yes"), notice_period: d(" 2 weeks ") }, STORED)
        .toSave,
    ).toEqual([
      { field: "needs_sponsorship", value: "yes", qualifier: "" },
      { field: "notice_period", value: "2 weeks", qualifier: "" },
    ]);
  });

  it("sends a keyed row only with both boxes filled, and names a half-filled one", () => {
    expect(
      changedAnswers(
        ALL,
        {
          work_authorization: d("no", "Canada"),
          years_of_experience: d("", "Python"),
          previously_employed: d("yes", " "),
        },
        STORED,
      ),
    ).toEqual({
      toSave: [{ field: "work_authorization", value: "no", qualifier: "Canada" }],
      incomplete: ["years_of_experience", "previously_employed"],
    });
  });
});

describe("saveSummary (NS-314)", () => {
  const none = { saved: 0, unchanged: 0, refused: 0, incomplete: 0, unreachable: false };

  it("says what was saved, and where to look for what wasn't", () => {
    expect([
      saveSummary({ ...none, saved: 1 }),
      saveSummary({ ...none, saved: 3 }),
      saveSummary({ ...none, saved: 2, refused: 1 }),
      saveSummary({ ...none, refused: 2 }),
      saveSummary({ ...none, saved: 1, incomplete: 1 }),
      saveSummary({ ...none, incomplete: 2 }),
    ]).toEqual([
      "Saved 1 answer.",
      "Saved 3 answers.",
      "Saved 2 answers. 1 answer wasn't saved: see the note by its question.",
      "2 answers weren't saved: see the notes by their questions.",
      "Saved 1 answer. Fill in both boxes for the question marked above.",
      "Fill in both boxes for the questions marked above.",
    ]);
  });

  it("says when nothing changed, and when Northstar stopped answering", () => {
    expect([
      saveSummary(none),
      saveSummary({ ...none, unchanged: 2 }),
      saveSummary({ ...none, saved: 1, unreachable: true }),
    ]).toEqual([
      "Nothing to save: no answer changed.",
      "Nothing changed: those answers were already saved.",
      "Saved 1 answer. Couldn't reach Northstar, so the rest weren't saved. Try again in a moment.",
    ]);
  });

  it("names the box a half-filled row is missing", () => {
    expect(incompleteWords("Country")).toBe("Not saved: fill in both the country and the answer.");
  });
});
