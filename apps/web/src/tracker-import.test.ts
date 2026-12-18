import { describe, expect, it } from "vitest";
import {
  errorWords,
  fileProblem,
  problemWords,
  resultLines,
  rowsLine,
  type TrackerProblem,
} from "./tracker-import";

// "Add your own tracker" (NS-510): every answer from the API in words, never a code or anything
// from the file.

const problem = (p: Partial<TrackerProblem>): TrackerProblem => ({
  line: 3,
  code: "bad_date",
  column: "applied_on",
  position: null,
  ...p,
});

describe("tracker words", () => {
  it("says how many jobs the tracker holds", () => {
    expect([rowsLine(0), rowsLine(1), rowsLine(12)]).toEqual([
      "You haven't added a tracker yet.",
      "Your tracker has 1 job in it.",
      "Your tracker has 12 jobs in it.",
    ]);
  });

  it("names each problem by its line and the tracker's own column", () => {
    expect([
      problemWords(problem({})),
      problemWords(problem({ code: "missing_column", line: 1, column: "outcome" })),
      problemWords(problem({ code: "unknown_column", line: 1, column: null, position: 6 })),
      problemWords(problem({ code: "not_listed", column: "channel" })),
      problemWords(problem({ code: "empty_name", column: null })),
    ]).toEqual([
      "Line 3: applied_on needs a real date: year, month and day, with dashes.",
      "The first row needs a column named outcome.",
      "Column 6 of the first row isn't one Northstar knows.",
      "Line 3: channel holds something that isn't on its list.",
      "Line 3: the company or the role is empty.",
    ]);
  });

  it("says nothing was added and counts the problems not listed", () => {
    expect(
      resultLines({ outcome: "refused", rows: 0, problems: [problem({})], moreProblems: 4 }),
    ).toEqual([
      "Nothing was added. Fix these lines, then add the file again.",
      "Line 3: applied_on needs a real date: year, month and day, with dashes.",
      "There are 4 more lines to fix after these.",
    ]);
  });

  it("says what an import or the same file again did", () => {
    expect([
      resultLines({ outcome: "imported", rows: 2, problems: [], moreProblems: 0 }),
      resultLines({ outcome: "unchanged", rows: 2, problems: [], moreProblems: 0 }),
    ]).toEqual([
      ["Added 2 jobs from your tracker."],
      ["This is the same file as before. Nothing changed."],
    ]);
  });

  it("refuses a file that isn't a CSV, is empty or is too big before it is read", () => {
    expect([
      fileProblem({ name: "tracker.xlsx", size: 10 }),
      fileProblem({ name: "tracker.csv", size: 0 }),
      fileProblem({ name: "tracker.CSV", size: 2_000_000 }),
      fileProblem({ name: "tracker.csv", size: 10 }),
    ]).toEqual([
      "Pick a CSV file. In your spreadsheet, save it as CSV first.",
      "That file is empty.",
      "That file is too big for a tracker. Keep it under 1 MB.",
      null,
    ]);
  });

  it("words a signed-out or failed save without a code", () => {
    expect([errorWords(401, undefined), errorWords(503, "unavailable")]).toEqual([
      "Sign in again, then add the file.",
      "Northstar couldn't save it just now. Nothing is lost. Try again.",
    ]);
  });
});
