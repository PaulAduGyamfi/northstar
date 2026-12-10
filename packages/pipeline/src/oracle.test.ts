import { describe, expect, it } from "vitest";
import { keyForOracleQuestion } from "./oracle.js";

// Paul's stored settings, as `readPackageInputs` gives them (synthetic values).
const settings = [
  { field: "work_authorization", qualifier: "United States", value: "yes" },
  { field: "needs_sponsorship", qualifier: "", value: "no" },
  { field: "previously_employed", qualifier: "Example Corp", value: "no" },
  { field: "previously_employed", qualifier: "Other Corp", value: "yes" },
  { field: "willing_to_relocate", qualifier: "", value: "yes" },
  { field: "age_18_or_older", qualifier: "", value: "yes" },
];
const keyFor = keyForOracleQuestion(settings, "Example Corp");

describe("keyForOracleQuestion (NS-391 slice 4b)", () => {
  it("names the sponsorship setting for the canonical question", () => {
    expect(keyFor("Will you now or in the future require visa sponsorship?")).toEqual({
      source: "setting",
      field: "needs_sponsorship",
      qualifier: null,
    });
  });

  it("names a keyed setting with the qualifier the question holds", () => {
    expect(keyFor("Are you legally authorized to work in United States?")).toEqual({
      source: "setting",
      field: "work_authorization",
      qualifier: "United States",
    });
  });

  it("names an eligibility setting in its known wording", () => {
    expect(keyFor("Are you at least 18 years of age?")).toEqual({
      source: "setting",
      field: "age_18_or_older",
      qualifier: null,
    });
  });

  it("names worked-here-before for the job's own company", () => {
    expect(keyFor("Have you previously been employed by Example Corp?")).toEqual({
      source: "setting",
      field: "previously_employed",
      qualifier: "Example Corp",
    });
  });

  it("names nothing for worked-here-before at another company", () => {
    expect(keyFor("Have you previously been employed by Other Corp?")).toBeNull();
  });

  it("names nothing for a question naming the company and another one", () => {
    expect(keyFor("Have you previously been employed by Example Corp or Other Corp?")).toBeNull();
  });

  it("names nothing for a question asking about the company's parent", () => {
    expect(
      keyFor("Have you previously been employed by Example Corp's parent company?"),
    ).toBeNull();
  });

  it("names nothing for a Yes/No setting an Oracle package never carries", () => {
    expect(keyFor("Are you willing to relocate?")).toBeNull();
  });

  it("names nothing for a negated question", () => {
    expect(keyFor("Will you not require visa sponsorship?")).toBeNull();
  });

  it("names nothing for a question that asks about someone else", () => {
    expect(keyFor("Will your spouse now or in the future require visa sponsorship?")).toBeNull();
  });

  // `answerFactual` still answers both. The wording check already refuses the lookalike letter;
  // only the disguise check refuses the hidden character.
  it("names nothing for a question with a lookalike letter", () => {
    expect(keyFor("Will you now or in the future requ\u0456re visa sponsorship?")).toBeNull();
  });

  it("names nothing for a question with a hidden character", () => {
    expect(keyFor("Will you now or in the future require visa\u200b sponsorship?")).toBeNull();
  });

  it("names nothing for a question no stored setting answers", () => {
    expect(
      keyForOracleQuestion([], "Example Corp")("Are you at least 18 years of age?"),
    ).toBeNull();
  });

  it("names nothing when the job's company is unknown, for worked-here-before", () => {
    expect(
      keyForOracleQuestion(settings, null)("Have you previously been employed by Example Corp?"),
    ).toBeNull();
  });
});
