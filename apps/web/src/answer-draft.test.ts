import { describe, expect, it } from "vitest";
import {
  type AnswerBody,
  AnswerBody as AnswerSchema,
  answerEditProblem,
  answerEditResultWords,
  answerLines,
  hasAnswerPreview,
} from "./answer-draft";

// The Queue's answer view (NS-281 slice 3b). Synthetic text only.

const ANSWER: AnswerBody = {
  question: "Why do you want to work at the company?",
  kind: "company_specific",
  shortText: "I led a billing migration and want to do that work here.",
  longText: null,
  storyCount: 1,
  atomCount: 2,
};

describe("answerLines", () => {
  it("says Paul wrote an answer himself in place of what it cites (NS-341)", () => {
    expect(answerLines({ ...ANSWER, storyCount: 0, atomCount: 0, writtenByYou: true }).at(-1)).toBe(
      "You wrote this answer yourself.",
    );
  });

  it("shows the job's own question and says the answer won't be reused (NS-374 item 10)", () => {
    expect(
      answerLines({
        ...ANSWER,
        kind: "this_application",
        question: "What would you change about our onboarding?",
      }).slice(0, 3),
    ).toEqual([
      "The job's question: What would you change about our onboarding?",
      "Answer: I led a billing migration and want to do that work here.",
      "Written for this job's own question. Northstar won't reuse it.",
    ]);
  });

  it("shows the question, the answer, how it is reused and what it cites", () => {
    expect(answerLines(ANSWER)).toEqual([
      "Question: Why do you want to work at the company?",
      "Answer: I led a billing migration and want to do that work here.",
      "Written for this company only.",
      "It uses 1 story and 2 resume lines of yours.",
    ]);
  });

  it("adds the longer version and says a reusable answer is reused", () => {
    expect(
      answerLines({
        ...ANSWER,
        kind: "reusable_narrative",
        longText: "A longer telling.",
        storyCount: 2,
        atomCount: 1,
      }),
    ).toEqual([
      "Question: Why do you want to work at the company?",
      "Answer: I led a billing migration and want to do that work here.",
      "Longer version: A longer telling.",
      "Reused for other companies once you approve it.",
      "It uses 2 stories and 1 resume line of yours.",
    ]);
  });

  it("says when it cites nothing and when the question is unknown", () => {
    expect(answerLines({ ...ANSWER, question: null, storyCount: 0, atomCount: 0 })).toEqual([
      "Question: a question Northstar no longer knows",
      "Answer: I led a billing migration and want to do that work here.",
      "Written for this company only.",
      "It uses none of your stories or resume lines.",
    ]);
  });
});

describe("AnswerBody", () => {
  it("refuses a body with an unknown kind", () => {
    expect(AnswerSchema.safeParse({ ...ANSWER, kind: "factual" }).success).toBe(false);
  });
});

describe("hasAnswerPreview", () => {
  it("is shown on answer requests only", () => {
    expect([hasAnswerPreview("answer"), hasAnswerPreview("email_reply")]).toEqual([true, false]);
  });
});

describe("answerEditProblem (NS-203 slice 6)", () => {
  it("refuses an empty, overlong or unchanged answer, and passes a real edit", () => {
    expect([
      answerEditProblem("I built it.", "   "),
      answerEditProblem("I built it.", "a".repeat(5001)) !== null,
      answerEditProblem("I built it.", " I built it. "),
      answerEditProblem("I built it.", "I built and ran it."),
    ]).toEqual([
      "The answer can't be empty.",
      true,
      "Nothing changed, so there's nothing to save.",
      null,
    ]);
  });
});

describe("answerEditResultWords (NS-203 slice 6)", () => {
  it("says a saved edit waits for Paul, and reads a second click as done", () => {
    expect([
      answerEditResultWords(200, undefined),
      answerEditResultWords(409, "not_pending"),
      answerEditResultWords(400, "invalid:names_company"),
    ]).toEqual([
      "Saved. Your words now wait for your OK.",
      "That answer isn't waiting any more, so nothing changed.",
      "Write {company} instead of the company's name. The answer is reused for other jobs.",
    ]);
  });
});
