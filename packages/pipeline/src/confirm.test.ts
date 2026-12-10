import { type ConfirmedMatch, matchQuestion } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import type { BankEntry, FormQuestion } from "./assemble.js";
import { confirmedFor, MAX_CONFIRMS_PER_PREPARE, worthConfirming } from "./confirm.js";

// Synthetic form questions and a bank keyed by canonical question id.
const q = (fieldName: string, label: string, extra: Partial<FormQuestion> = {}): FormQuestion => ({
  fieldName,
  label,
  required: true,
  maxLength: null,
  choices: null,
  ...extra,
});
const BANK: ReadonlyMap<string, BankEntry> = new Map([
  [
    "why-this-company",
    { answerId: "ans-1", version: 1, shortText: "I like what {company} builds.", longText: null },
  ],
]);
// Code leaves this label new, and why-this-company is among the confirm step's candidates for it.
const CLOSE = "What drew you to us?";
const whyCompany = matchQuestion("Why do you want to join Example Co?");
if (whyCompany.status !== "matched") throw new Error("fixture must match");
const MODEL_PICK: ConfirmedMatch = {
  match: { ...whyCompany, confirmedBy: "model" },
  by: "model",
};

// A confirm port that records each label it was asked about.
function fakeConfirm(answer: () => Promise<ConfirmedMatch> = async () => MODEL_PICK) {
  const asked: string[] = [];
  return {
    asked,
    confirm: async (label: string) => {
      asked.push(label);
      return answer();
    },
  };
}

describe("worthConfirming (NS-374 item 10)", () => {
  it("asks about a required free-text question code left new, with a banked answer offered", () => {
    expect(worthConfirming(q("question_1", CLOSE), BANK)).toBe(true);
  });

  it("never asks about an optional question, which stays blank either way", () => {
    expect(worthConfirming(q("question_1", CLOSE, { required: false }), BANK)).toBe(false);
  });

  it("never asks about a choice question", () => {
    expect(worthConfirming(q("question_1", CLOSE, { choices: ["Yes", "No"] }), BANK)).toBe(false);
  });

  it("never asks about a label code already matches", () => {
    expect(worthConfirming(q("question_1", "Why do you want to join Example Co?"), BANK)).toBe(
      false,
    );
  });

  it("never asks about a negated question", () => {
    expect(worthConfirming(q("question_1", "Why would you not want to join us?"), BANK)).toBe(
      false,
    );
  });

  it("never asks about a disguised label with a lookalike letter", () => {
    // "drеw" with a Cyrillic е.
    expect(worthConfirming(q("question_1", "What dr\u0435w you to us?"), BANK)).toBe(false);
  });

  it("never asks when no offered question has a banked answer", () => {
    expect(worthConfirming(q("question_1", CLOSE), new Map())).toBe(false);
  });
});

describe("confirmedFor (NS-374 item 10)", () => {
  it("keeps the model's pick by field name", async () => {
    const port = fakeConfirm();
    const result = await confirmedFor([q("question_1", CLOSE)], BANK, port.confirm);
    expect(port.asked).toEqual([CLOSE]);
    expect([...result.confirmed.keys()]).toEqual(["question_1"]);
    expect(result).toMatchObject({ calls: 1, failed: 0 });
  });

  it("keeps nothing when the step answers code's own match", async () => {
    const port = fakeConfirm(async () => ({ match: matchQuestion(CLOSE), by: "rules" }));
    const result = await confirmedFor([q("question_1", CLOSE)], BANK, port.confirm);
    expect(result.confirmed.size).toBe(0);
  });

  it("keeps nothing for a call that throws, and counts it", async () => {
    const port = fakeConfirm(async () => {
      throw new Error("held back");
    });
    const result = await confirmedFor([q("question_1", CLOSE)], BANK, port.confirm);
    expect(result).toMatchObject({ calls: 1, failed: 1 });
    expect(result.confirmed.size).toBe(0);
  });

  it("makes no call for a form with nothing worth confirming", async () => {
    const port = fakeConfirm();
    await confirmedFor(
      [
        q("question_1", "Why do you want to join Example Co?"),
        q("question_2", CLOSE, { required: false }),
      ],
      BANK,
      port.confirm,
    );
    expect(port.asked).toEqual([]);
  });

  it("makes at most three calls a package", async () => {
    const port = fakeConfirm();
    const questions = Array.from({ length: 5 }, (_, i) => q(`question_${i}`, CLOSE));
    const result = await confirmedFor(questions, BANK, port.confirm);
    expect(port.asked).toHaveLength(MAX_CONFIRMS_PER_PREPARE);
    expect(result.calls).toBe(3);
  });
});
