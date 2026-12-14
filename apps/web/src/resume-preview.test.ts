import { describe, expect, it } from "vitest";
import {
  changeLines,
  checkBadges,
  notClaimedLead,
  pdfBytes,
  sectionHeading,
  sourceWords,
} from "./resume-preview";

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

// Where each line came from and the checks it passed (NS-413).
describe("checkBadges", () => {
  it("gives one badge per check that passed, in a fixed order", () => {
    expect(
      checkBadges({ onePage: true, fromYourResume: true, factsUnchanged: true, reworded: false }),
    ).toEqual([
      "Fits on one page",
      "Every line comes from your resume",
      "Employers, titles and dates as on your resume",
    ]);
  });

  it("gives no badge for a check that failed or couldn't be made", () => {
    expect(
      checkBadges({ onePage: null, fromYourResume: false, factsUnchanged: false, reworded: true }),
    ).toEqual([]);
  });
});

describe("checkBadges for a reworded resume", () => {
  it("says the lines are built from the resume's lines and reworded by Claude, never that they are its own", () => {
    expect(
      checkBadges({ onePage: true, fromYourResume: true, factsUnchanged: true, reworded: true }),
    ).toEqual([
      "Fits on one page",
      "Every line is built from your resume's lines",
      "Employers, titles and dates as on your resume",
      "Reworded by Claude: facts and numbers checked, so read its meaning yourself",
    ]);
  });
});

describe("sectionHeading", () => {
  const section = (
    kind: "summary" | "role" | "work",
    title: string | null,
    employer: string | null,
  ) => ({ kind, title, employer, lines: [] });

  it("names a role as on the resume, and says so when the role can't be named", () => {
    expect([
      sectionHeading(section("role", "Engineer", "Example Co")),
      sectionHeading(section("role", null, null)),
      sectionHeading(section("summary", null, null)),
      sectionHeading(section("work", "A tool", null)),
    ]).toEqual(["Engineer at Example Co", "A past job", "Summary", "A tool"]);
  });
});

describe("sourceWords", () => {
  it("quotes the resume lines a line came from", () => {
    expect([sourceWords("role", ["Built a thing"]), sourceWords("role", ["A", "B"])]).toEqual([
      { lead: "From your resume:", lines: ["Built a thing"] },
      { lead: "From these lines of your resume:", lines: ["A", "B"] },
    ]);
  });

  it("says when a line's source can't be found, and names the work list for a projects line", () => {
    expect([sourceWords("role", []), sourceWords("work", ["Wrote a tool."])]).toEqual([
      { lead: "Northstar can't find the line this came from.", lines: [] },
      { lead: "From your list of work since your last job.", lines: [] },
    ]);
  });
});

it("decodes Word downloads only when the document is identified as Word", () => {
  const word = btoa("PK\x03\x04");
  expect([pdfBytes(word), pdfBytes(word, true), pdfBytes(btoa("%PDF-"), true)]).toEqual([
    null,
    new Uint8Array([80, 75, 3, 4]),
    null,
  ]);
});
