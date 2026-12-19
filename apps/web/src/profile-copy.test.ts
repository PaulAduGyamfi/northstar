import { describe, expect, it } from "vitest";
import {
  answerView,
  citesLine,
  DRAFTABLE,
  DraftedBody,
  draftProblem,
  HEADLINE_CODE,
} from "./profile-copy";
import { fixWords } from "./profile-grade";

describe("profile copy words (NS-558 slice 2)", () => {
  it("offers a draft for the About and README fixes only, each a fix the page words", () => {
    expect(DRAFTABLE).toEqual({
      linkedin_no_about: "linkedin_about",
      github_no_profile_readme: "github_readme",
    });
    for (const code of [...Object.keys(DRAFTABLE), HEADLINE_CODE]) {
      const fix = {
        kind: "finding" as const,
        source: "linkedin" as const,
        code,
        dimension: "credibility" as const,
        impact: 3,
        count: 1,
        subjects: [],
        profiles: [],
      };
      expect(fixWords(fix)).not.toBe(null);
    }
  });

  it("says how many items the draft rests on, one or many", () => {
    expect([citesLine(1), citesLine(3)]).toEqual([
      "Every sentence comes from 1 of your stories or resume lines.",
      "Every sentence comes from 3 of your stories and resume lines.",
    ]);
  });

  it("words every refusal the API sends, and anything else as the general one", () => {
    const codes = ["no_evidence", "not_drafted", "off", "paused", "busy"];
    const words = codes.map(draftProblem);
    expect(new Set(words).size).toBe(codes.length);
    expect(words).not.toContain(draftProblem("unavailable"));
    expect([draftProblem(null), draftProblem("weird_code")]).toEqual([
      "The draft couldn't be made right now. Nothing is lost.",
      "The draft couldn't be made right now. Nothing is lost.",
    ]);
  });

  it("takes a draft only with text and a whole count", () => {
    expect([
      DraftedBody.safeParse({ text: "I wrote it.", cites: 2 }).success,
      DraftedBody.safeParse({ text: "", cites: 2 }).success,
      DraftedBody.safeParse({ text: "I wrote it.", cites: 1.5 }).success,
    ]).toEqual([true, false, false]);
  });
});

describe("answerView (NS-558 slice 2)", () => {
  it("shows a draft only from an ok answer of the right shape", () => {
    expect([
      answerView(true, { text: "I wrote it.", cites: 1 }),
      answerView(false, { text: "I wrote it.", cites: 1 }),
      answerView(true, { text: "", cites: 1 }),
    ]).toEqual([
      { draft: { text: "I wrote it.", cites: 1 } },
      { message: draftProblem(null) },
      { message: draftProblem(null) },
    ]);
  });

  it("words a refusal by its code, and an answer with no readable code as the general one", () => {
    expect([
      answerView(false, { error: "no_evidence" }),
      answerView(false, { error: 409 }),
      answerView(false, null),
    ]).toEqual([
      { message: draftProblem("no_evidence") },
      { message: draftProblem(null) },
      { message: draftProblem(null) },
    ]);
  });
});
