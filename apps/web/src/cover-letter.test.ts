import { describe, expect, it } from "vitest";
import {
  addedLine,
  letterProblem,
  letterResultWords,
  NO_LETTER,
  REMOVED,
  removeResultWords,
} from "./cover-letter";

// "Your cover letter" on Settings (NS-390 slice 2a): the page's checks and words.

describe("letterProblem", () => {
  it("lets a PDF under 5 MB go", () => {
    expect(letterProblem({ name: "Letter.PDF", size: 2048 })).toBeNull();
  });

  it("says what to fix for a file that isn't a PDF, is empty or is too big", () => {
    expect([
      letterProblem({ name: "letter.docx", size: 2048 }),
      letterProblem({ name: "letter.pdf", size: 0 }),
      letterProblem({ name: "letter.pdf", size: 5 * 1024 * 1024 + 1 }),
    ]).toEqual([
      "Northstar takes a PDF only. Save your letter as a PDF and try again.",
      "That file is empty. Pick your cover letter again.",
      "That file is bigger than 5 MB. Save it as a PDF without pictures.",
    ]);
  });
});

describe("letterResultWords", () => {
  it("says the letter was added, or that it was already the one added", () => {
    expect([
      letterResultWords(200, { outcome: "added" }),
      letterResultWords(200, { outcome: "unchanged" }),
    ]).toEqual([
      "Added. This is now your cover letter.",
      "This is the cover letter you already added. Nothing changed.",
    ]);
  });

  it("words the API's refusals and failures", () => {
    expect([
      letterResultWords(400, null, "file_type"),
      letterResultWords(400, null, "too_large"),
      letterResultWords(400, null, "empty"),
      letterResultWords(400, null, "invalid_input"),
      letterResultWords(413, null),
      letterResultWords(401, null),
      letterResultWords(503, null, "unavailable"),
    ]).toEqual([
      "Northstar takes a PDF only. Save your letter as a PDF and try again.",
      "That file is bigger than 5 MB. Save it as a PDF without pictures.",
      "That file is empty. Pick your cover letter again.",
      "Northstar couldn't take that file. Rename it to something short, then try again.",
      "That file is bigger than 5 MB. Save it as a PDF without pictures.",
      "You've been signed out. Sign in again, then add your letter.",
      "Northstar couldn't save it right now. Try again in a few minutes.",
    ]);
  });
});

describe("removeResultWords", () => {
  it("says it was removed, or that there was nothing to remove", () => {
    expect([removeResultWords(200, true), removeResultWords(200, false)]).toEqual([
      REMOVED,
      "There was no cover letter to remove.",
    ]);
  });
});

describe("addedLine", () => {
  it("says the day it was added", () => {
    expect([addedLine("2026-12-10T12:00:00Z", "en-US"), NO_LETTER]).toEqual([
      "You added your cover letter on Dec 10, 2026.",
      "You haven't added a cover letter.",
    ]);
  });
});
