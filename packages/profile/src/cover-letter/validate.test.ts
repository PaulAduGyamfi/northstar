import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "../answer/evidence.js";
import type { CoverLetterDraft } from "./schema.js";
import { coverLetterBody, validateCoverLetter } from "./validate.js";

// Synthetic evidence (the repo is public): invented stories and resume lines.
const STORY: EvidenceItem = {
  id: "story-1",
  kind: "story",
  text: "Moving payments to Postgres. The payments service ran on a single MySQL server. I planned the move to Postgres with zero downtime. We moved 3 services over two weekends. Checkout errors fell by 40%.",
  checkText:
    "The payments service ran on a single MySQL server. I planned the move to Postgres with zero downtime. We moved 3 services over two weekends. Checkout errors fell by 40%.",
};
const ATOM: EvidenceItem = {
  id: "atom-1",
  kind: "atom",
  text: "Wrote the on-call runbook for the payments team.",
};
const EVIDENCE = [STORY, ATOM];

type Sentence = CoverLetterDraft["paragraphs"][number]["sentences"][number];
const sentence = (text: string, ...cites: [string, string][]): Sentence => ({
  text,
  cites: cites.map(([id, quote]) => ({ id, quote })),
});
const letter = (...paragraphs: Sentence[][]): CoverLetterDraft => ({
  paragraphs: paragraphs.map((sentences) => ({ sentences })),
  followUps: [],
});

const MOVE = sentence(
  "I planned the move to Postgres with zero downtime, and we moved 3 services over two weekends.",
  ["story-1", "I planned the move to Postgres with zero downtime."],
  ["story-1", "We moved 3 services over two weekends."],
);
const RUNBOOK = sentence("I wrote the on-call runbook for the payments team.", [
  "atom-1",
  "Wrote the on-call runbook for the payments team.",
]);

describe("validateCoverLetter", () => {
  it("passes a body whose every sentence quotes and is backed by its evidence", () => {
    expect(validateCoverLetter(letter([MOVE], [RUNBOOK]), EVIDENCE)).toEqual({ ok: true });
  });

  it("numbers sentences across paragraphs when one cites a quote that isn't in its item", () => {
    const bad = sentence("I led the payments team.", ["atom-1", "Led the payments team."]);
    expect(validateCoverLetter(letter([MOVE], [RUNBOOK, bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 2, problem: "cite 0 quote is not in its item" }],
    });
  });

  it("refuses a number its own quotes don't hold", () => {
    const bad = sentence("We moved 5 services over two weekends.", [
      "story-1",
      "We moved 3 services over two weekends.",
    ]);
    expect(validateCoverLetter(letter([bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 0, problem: "number at word 2 is not in its quotes" }],
    });
  });

  it("refuses a name none of its cited items hold", () => {
    const bad = sentence("At Globex I planned the move to Postgres with zero downtime.", [
      "story-1",
      "I planned the move to Postgres with zero downtime.",
    ]);
    expect(validateCoverLetter(letter([bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 0, problem: "name at word 1 is not in its cited items" }],
    });
  });

  it("refuses a link even when every word is otherwise backed", () => {
    const bad = sentence(
      "I wrote the on-call runbook for the payments team at runbooks.example.com.",
      ["atom-1", "Wrote the on-call runbook for the payments team."],
    );
    expect(validateCoverLetter(letter([bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 0, problem: "word 10 is a link or address that isn't in its quotes" }],
    });
  });

  it("refuses a commitment word its quotes don't hold", () => {
    const bad = sentence(
      "I can start soon and I wrote the on-call runbook for the payments team.",
      ["atom-1", "Wrote the on-call runbook for the payments team."],
    );
    expect(validateCoverLetter(letter([bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 0, problem: "commitment word at word 2 is not in its quotes" }],
    });
  });

  it("refuses a sentence holding a line break", () => {
    const bad = sentence("I wrote the on-call runbook\nfor the payments team.", [
      "atom-1",
      "Wrote the on-call runbook for the payments team.",
    ]);
    expect(validateCoverLetter(letter([bad]), EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: 0, problem: "the sentence has a hidden or unusual space" }],
    });
  });

  it("refuses a body longer than the limit", () => {
    const body = coverLetterBody(letter([RUNBOOK]));
    expect(validateCoverLetter(letter([RUNBOOK]), EVIDENCE, body.length - 1)).toEqual({
      ok: false,
      failures: [
        { sentence: null, problem: `longer than the limit of ${body.length - 1} characters` },
      ],
    });
  });

  it("refuses more than ten sentences across the letter", () => {
    const eleven = letter(
      [RUNBOOK, RUNBOOK, RUNBOOK, RUNBOOK],
      [RUNBOOK, RUNBOOK, RUNBOOK, RUNBOOK],
      [RUNBOOK, RUNBOOK, RUNBOOK],
    );
    expect(validateCoverLetter(eleven, EVIDENCE)).toEqual({
      ok: false,
      failures: [{ sentence: null, problem: "more than 10 sentences" }],
    });
  });
});

describe("coverLetterBody", () => {
  it("joins sentences with a space and paragraphs with a blank line", () => {
    expect(coverLetterBody(letter([MOVE, RUNBOOK], [RUNBOOK]))).toBe(
      `${MOVE.text} ${RUNBOOK.text}\n\n${RUNBOOK.text}`,
    );
  });
});
