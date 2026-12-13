import { describe, expect, it } from "vitest";
import { importedAnswers } from "./profile-answers";

const items = [
  { canonicalId: "about-yourself", question: "Tell us about yourself.", text: null },
  { canonicalId: "strengths", question: "What are your strengths?", text: null },
];

describe("importedAnswers", () => {
  it("loads only known, nonempty drafts within the answer limit", () => {
    expect(
      importedAnswers(
        { "about-yourself": "I build software.", strengths: " ", unknown: "X" },
        items,
      ),
    ).toEqual({ "about-yourself": "I build software." });
    expect(importedAnswers({ "about-yourself": "x".repeat(5001) }, items)).toBe(null);
  });

  it("ignores arrays and malformed content", () => {
    expect([
      importedAnswers([], items),
      importedAnswers(null, items),
      importedAnswers("text", items),
    ]).toEqual([null, null, null]);
  });
});
