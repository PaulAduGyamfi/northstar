import { describe, expect, it } from "vitest";
import { notSameWords, pairRow } from "./duplicates";

// Saved jobs that look alike (NS-284): the words the Jobs page shows. Invented jobs only.

describe("pairRow", () => {
  it("shows both jobs with their companies and how alike they are", () => {
    expect(
      pairRow({
        suggestionId: "s1",
        alike: 93,
        jobs: [
          { jobId: "a", title: "Backend Engineer", company: "Initech" },
          { jobId: "b", title: null, company: null },
        ],
      }),
    ).toEqual({
      jobs: [
        { jobId: "a", title: "Backend Engineer", company: "Initech" },
        { jobId: "b", title: null, company: null },
      ],
      key: "s1",
      suggestionId: "s1",
      first: "Backend Engineer at Initech",
      second: "Job without a title",
      alike: "93% alike",
    });
  });
});

describe("notSameWords", () => {
  it("says the pair won't show again once saved, or saved before", () => {
    expect([notSameWords("dismissed"), notSameWords("already")]).toEqual(
      new Array(2).fill("Got it. Northstar won't show this pair again."),
    );
  });

  it("says a pair that's gone can't be found, and anything else couldn't be saved", () => {
    expect([notSameWords("not_found"), notSameWords("unavailable"), notSameWords(null)]).toEqual([
      "Northstar can't find this pair now.",
      "Northstar couldn't save that. Try again.",
      "Northstar couldn't save that. Try again.",
    ]);
  });
});
