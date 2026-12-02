import { describe, expect, it } from "vitest";
import { changeLines, notClaimedLead, pdfBytes } from "./resume-preview";

// The resume preview's words in the Queue (NS-318 slice 1b). Invented skills only.

const CHANGES = { linesUsed: 6, linesInResume: 9, addedSkills: [], projects: false };

describe("changeLines", () => {
  it("says how many of the resume's lines it uses when some are left out", () => {
    expect(changeLines(CHANGES)).toEqual([
      "Uses 6 of your 9 lines: the ones that fit this job best. The rest are left out to keep it to one page.",
    ]);
  });

  it("says it uses every line, then the added skills and the projects, in that order", () => {
    expect(
      changeLines({
        linesUsed: 3,
        linesInResume: 3,
        addedSkills: ["Postgres", "Go"],
        projects: true,
      }),
    ).toEqual([
      "Uses all 3 lines of your resume.",
      "Adds skills your experience shows: Postgres, Go.",
      "Adds your projects since your last job.",
    ]);
  });

  it("says nothing changed when the resume has no lines and nothing was added", () => {
    expect(changeLines({ ...CHANGES, linesUsed: 0, linesInResume: 0 })).toEqual([
      "Nothing changed from your resume.",
    ]);
  });

  it("says nothing about lines when it uses more than the resume now has", () => {
    expect(changeLines({ ...CHANGES, linesUsed: 10 })).toEqual([
      "Nothing changed from your resume.",
    ]);
  });

  it("says it can't tell when the API has no changes", () => {
    expect(changeLines(null)).toEqual(["Northstar can't say what changed for this one."]);
  });
});

describe("notClaimedLead", () => {
  it("says every requirement is backed up when none is missing", () => {
    expect(notClaimedLead([])).toBe(
      "Your resume backs up every requirement Northstar found in the job.",
    );
  });

  it("introduces the list when some are missing", () => {
    expect(notClaimedLead(["Kubernetes"])).toBe(
      "The job asks for these, and your resume doesn't claim them. Northstar never adds what you haven't done:",
    );
  });
});

describe("pdfBytes", () => {
  it("decodes the API's base64 into the PDF's bytes", () => {
    expect(Array.from(pdfBytes(btoa("%PDF-1")) ?? [])).toEqual([37, 80, 68, 70, 45, 49]);
  });

  it("gives null for text that isn't base64, and for bytes that aren't a PDF", () => {
    expect([pdfBytes("not base64!"), pdfBytes(btoa("<html>"))]).toEqual([null, null]);
  });
});
