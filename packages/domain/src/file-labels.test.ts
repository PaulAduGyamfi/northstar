import { describe, expect, it } from "vitest";
import { isCoverLetterLabel, isResumeLabel, namesCoverLetter } from "./file-labels.js";

// Which file an upload asks for (NS-390): one rule for the producer and the Gate.

describe("file labels", () => {
  it("reads a resume box by its own words, marks and case aside", () => {
    expect(
      ["Resume*", "Your CV (required)", "Résumé:", "Curriculum vitae"].map(isResumeLabel),
    ).toEqual([true, true, true, true]);
  });

  it("reads a cover letter box by its own words", () => {
    expect(["Cover letter", "Cover Letter *", "Your cover letter"].map(isCoverLetterLabel)).toEqual(
      [true, true, true],
    );
  });

  it("reads a box naming both as neither, so it waits for Paul", () => {
    const both = "Resume or cover letter";
    expect([isResumeLabel(both), isCoverLetterLabel(both), namesCoverLetter(both)]).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("reads any other box as neither", () => {
    expect(
      ["Portfolio", "Transcript", "Covering note"].flatMap((l) => [
        isResumeLabel(l),
        isCoverLetterLabel(l),
      ]),
    ).toEqual([false, false, false, false, false, false]);
  });
});
