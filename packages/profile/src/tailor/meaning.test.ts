import { describe, expect, it } from "vitest";
import { meaningChanges, stem } from "./meaning.js";
import type { MasterResume, TailoredResume } from "./types.js";

// The meaning rule for reworded lines (NS-424). Synthetic atoms only.

function master(quote: string): MasterResume {
  return {
    roles: [
      {
        id: "role-1",
        title: "Engineer",
        employer: "Acme",
        startMonth: "2021-01",
        endMonth: null,
        isCurrent: true,
      },
    ],
    atoms: [{ id: "atom-1", roleId: "role-1", sourceQuote: quote, what: quote, how: [] }],
    skills: [],
  } as unknown as MasterResume;
}

function page(text: string, where: "section" | "summary" = "section"): TailoredResume {
  const line = { text, atomIds: ["atom-1"] };
  return {
    summary: where === "summary" ? [line] : [],
    sections: [{ roleId: "role-1", lines: where === "section" ? [line] : [] }],
    skills: [],
    notClaimed: [],
  };
}

const problems = (quote: string, text: string, where: "section" | "summary" = "section") =>
  meaningChanges(page(text, where), master(quote)).map((f) => f.problem);

describe("meaningChanges", () => {
  it("refuses a line that drops the atom's leading verb", () => {
    expect(
      problems(
        "Assisted senior engineers who designed the payments API",
        "Designed the payments API",
      ),
    ).toEqual(["it drops its atom's leading verb", "it drops a word saying the work was shared"]);
  });

  it("refuses a line that drops one number of a from-to pair", () => {
    expect(problems("Cut p99 latency from 400 ms to 200 ms", "Cut p99 latency to 200 ms")).toEqual([
      "it changes a from-to pair of numbers",
    ]);
  });

  it("refuses a dropped pair whose last number ends the sentence or a clause", () => {
    expect([
      problems("Cut costs from 400 to 200.", "Cut costs to 200"),
      problems("Cut costs from $1,000 to $2,000, then grew", "Cut costs to $2,000, then grew"),
    ]).toEqual([
      ["it changes a from-to pair of numbers"],
      ["it changes a from-to pair of numbers"],
    ]);
  });

  it("refuses a dropped percent pair and keeps a pair followed by a comma", () => {
    expect([
      problems("Raised conversion from 40% to 90%", "Raised conversion to 90%"),
      problems(
        "Cut latency from 400 to 200, saving money",
        "Cut latency from 400 to 200 and saved money",
      ),
    ]).toEqual([["it changes a from-to pair of numbers"], []]);
  });

  it("reads a long run of punctuation in one word quickly", () => {
    const started = Date.now();
    problems("Designed the API", `Designed the a${"!".repeat(50_000)}b API`);
    expect(Date.now() - started < 1_000).toBe(true);
  });

  it("refuses a line that swaps a from-to pair", () => {
    expect(
      problems("Cut p99 latency from 400 ms to 200 ms", "Cut p99 latency from 200 ms to 400 ms"),
    ).toEqual(["it changes a from-to pair of numbers"]);
  });

  it("refuses a line that drops a negation", () => {
    expect(
      problems("Shipped the release without downtime", "Shipped the release with downtime"),
    ).toEqual(["it drops a negation"]);
  });

  it("refuses a line that drops a co- word", () => {
    expect(problems("Co-led the billing migration", "Led the billing migration")).toEqual([
      "it drops its atom's leading verb",
      "it drops a word saying the work was shared",
    ]);
  });

  it("keeps a rewording that keeps the verb, the shared-work word and the pair", () => {
    expect(
      problems(
        "Helped cut p99 latency from 400 ms to 200 ms",
        "Helped the team cut p99 latency from 400 ms to 200 ms",
      ),
    ).toEqual([]);
  });

  it("keeps a verb in another tense", () => {
    expect(problems("Designed the payments API", "Designing the payments API")).toEqual([]);
  });

  it("asks a summary line for the shared-work word but not the leading verb", () => {
    expect(
      problems("Assisted engineers on the payments API", "Engineer on the payments API", "summary"),
    ).toEqual(["it drops a word saying the work was shared"]);
  });

  it("stems verbs and keeps short ones whole", () => {
    expect([stem("designed"), stem("designs"), stem("led"), stem("Contributed")]).toEqual([
      "design",
      "design",
      "led",
      "contribut",
    ]);
  });
});
