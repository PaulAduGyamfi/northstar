import { describe, expect, it } from "vitest";
import {
  answerLimit,
  answerProblem,
  limitLine,
  questionPlace,
  savedWords,
  updateSelection,
} from "./typed-answer";

// Typing an answer for a question an application stopped at (NS-341): the page's words and checks.

describe("typed answers", () => {
  it("keeps the employer's order when checking and unchecking more than one answer", () => {
    const choices = ["First shift", "Second shift", "Overnight"];
    const one = updateSelection(choices, "", "Overnight", true);
    const two = updateSelection(choices, one, "First shift", true);
    const back = updateSelection(choices, two, "Overnight", false);
    expect([one, two, back, updateSelection(choices, back, "First shift", false)]).toEqual([
      "Overnight",
      "First shift\nOvernight",
      "First shift",
      "",
    ]);
  });

  it("never describes a changed choice as saved", () => {
    expect(savedWords(409, "answer_changed")).toContain("changed");
  });

  it("takes the form's own limit, never more than the bank holds", () => {
    expect([answerLimit(300), answerLimit(null), answerLimit(9000)]).toEqual([300, 5000, 5000]);
  });

  it("says the limit in plain words", () => {
    expect(limitLine(300)).toBe("Up to 300 characters.");
  });

  it("asks for an answer before sending an empty one, and a shorter one over the limit", () => {
    expect([
      answerProblem("  ", 10),
      answerProblem("x".repeat(11), 10),
      answerProblem("Hi", 10),
    ]).toEqual([
      "Type an answer first.",
      "Make it shorter. The form takes up to 10 characters.",
      null,
    ]);
  });

  it("words each answer from the server without a code", () => {
    expect([
      savedWords(200, null),
      savedWords(409, "already_waiting"),
      savedWords(404, "not_waiting"),
      savedWords(400, "invalid:too_long"),
      savedWords(400, "invalid:names_company"),
      savedWords(503, "unavailable"),
    ]).toEqual([
      "Saved. It is waiting for your OK in Review.",
      "An answer for this question is already waiting in Review.",
      "This application isn't waiting on that question any more.",
      "That answer is too long for the form.",
      "Write {company} instead of the company's name, so the answer fits other jobs too.",
      "That did not save. Try again in a minute.",
    ]);
  });

  it("numbers each question when there is more than one, and says nothing for one", () => {
    expect([questionPlace(0, 2), questionPlace(1, 2), questionPlace(0, 1)]).toEqual([
      "Question 1 of 2",
      "Question 2 of 2",
      null,
    ]);
  });
});
