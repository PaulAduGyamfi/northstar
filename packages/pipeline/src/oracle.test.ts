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

  it("names worked-here-before only for the job's own company", () => {
    expect(keyFor("Have you previously been employed by Example Corp?")).toEqual({
      source: "setting",
      field: "previously_employed",
      qualifier: "Example Corp",
    });
    expect(keyFor("Have you previously been employed by Other Corp?")).toBeNull();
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

  it("names nothing for a question with lookalike letters", () => {
    expect(keyFor("Will you now or in the future require visа sponsorship?")).toBeNull();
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
