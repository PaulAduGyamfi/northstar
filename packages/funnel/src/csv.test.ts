import { describe, expect, it } from "vitest";
import { MAX_TRACKER_ROWS, parseCsv, parseTracker, parseTrackerProblems } from "./csv.js";

// Synthetic companies only (the repo is public).
const HEADER = "company,role,applied_on,stage_reached,outcome,outcome_on,channel,notes";

describe("parseCsv", () => {
  it("reads quoted fields with commas, doubled quotes and CRLF line ends", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  it("keeps a newline inside quotes as part of the field", () => {
    expect(parseCsv('a,"line one\nline two"\n')).toEqual([["a", "line one\nline two"]]);
  });
});

describe("parseTracker", () => {
  it("reads valid rows with their file line numbers and drops notes", () => {
    const text = `${HEADER}\nGlobex,Backend Engineer,2026-03-02,screen,rejected,2026-03-20,referral,"call went ok, then no"\nInitech,Platform Engineer,2026-04-01,applied,open,,,\n`;
    expect(parseTracker(text)).toEqual({
      ok: true,
      value: [
        {
          line: 2,
          company: "Globex",
          role: "Backend Engineer",
          appliedOn: "2026-03-02",
          stageReached: "screen",
          outcome: "rejected",
          outcomeOn: "2026-03-20",
          channel: "referral",
        },
        {
          line: 3,
          company: "Initech",
          role: "Platform Engineer",
          appliedOn: "2026-04-01",
          stageReached: "applied",
          outcome: "open",
          outcomeOn: null,
          channel: null,
        },
      ],
    });
  });

  it("accepts the columns in any order and without the optional ones", () => {
    const text =
      "role,company,outcome,stage_reached,applied_on\nEngineer,Globex,open,applied,2026-03-02\n";
    const parsed = parseTracker(text);
    expect(parsed.ok && parsed.value[0]?.company).toBe("Globex");
  });

  it("refuses a missing or unknown column before reading any row", () => {
    expect(parseTracker("company,role,applied_on,stage,outcome\n")).toEqual({
      ok: false,
      error: [
        { line: 1, problem: "missing column stage_reached" },
        { line: 1, problem: "unknown column stage" },
      ],
    });
  });

  it("refuses bad rows by line number, naming the problem, never echoing the row", () => {
    const text = [
      HEADER,
      "Globex,Engineer,03/02/2026,screen,rejected,,cold,",
      "Initech,Engineer,2026-04-01,phone,open,,,",
      ",Engineer,2026-04-01,applied,open,,,",
      "Hooli,Engineer,2026-04-10,applied,rejected,2026-04-01,,",
      "Acme,Engineer,2026-04-10,screen,offer,,,",
      "Stark,Engineer,2026-02-30,applied,open,,friend,",
    ].join("\n");
    expect(parseTracker(text)).toEqual({
      ok: false,
      error: [
        { line: 2, problem: "applied_on must be a real date YYYY-MM-DD" },
        {
          line: 3,
          problem:
            "stage_reached must be one of applied, responded, screen, technical, onsite, offer",
        },
        { line: 4, problem: "company and role can't be empty" },
        { line: 5, problem: "outcome_on is before applied_on" },
        { line: 6, problem: "an offer outcome needs stage_reached offer" },
        { line: 7, problem: "applied_on must be a real date YYYY-MM-DD" },
      ],
    });
  });

  it("counts blank lines when it names a bad row's line", () => {
    const text = `${HEADER}\n\nGlobex,Engineer,soon,screen,rejected,,,\n`;
    expect(parseTracker(text)).toEqual({
      ok: false,
      error: [{ line: 3, problem: "applied_on must be a real date YYYY-MM-DD" }],
    });
  });

  it("reads an Excel export that starts with a byte-order mark", () => {
    const parsed = parseTracker(`\uFEFF${HEADER}\nGlobex,Engineer,2026-03-02,applied,open,,,\n`);
    expect(parsed.ok).toBe(true);
  });

  it("refuses a file with no rows", () => {
    expect(parseTracker(`${HEADER}\n`)).toEqual({
      ok: false,
      error: [{ line: 0, problem: "no rows in the file" }],
    });
  });
});

describe("parseTrackerProblems", () => {
  it("names an unknown column by its place, never by the header text", () => {
    const parsed = parseTrackerProblems("company,role,applied_on,Secret Header,outcome\n");
    expect(parsed.ok ? [] : parsed.error.map(({ problem: _, ...rest }) => rest)).toEqual([
      { line: 1, code: "missing_column", column: "stage_reached", position: null },
      { line: 1, code: "unknown_column", column: null, position: 4 },
    ]);
  });

  it("gives each bad row a code and one of the tracker's own column names", () => {
    const text = [
      HEADER,
      "Globex,Engineer,03/02/2026,screen,rejected,,cold,",
      "Initech,Engineer,2026-04-01,phone,open,,,",
      ",Engineer,2026-04-01,applied,open,,,",
      "Hooli,Engineer,2026-04-10,applied,rejected,2026-04-01,,",
      "Acme,Engineer,2026-04-10,screen,offer,,,",
      "Stark,Engineer,2026-04-10,applied,open,,friend,",
    ].join("\n");
    const parsed = parseTrackerProblems(text);
    expect(parsed.ok ? [] : parsed.error.map((e) => [e.line, e.code, e.column])).toEqual([
      [2, "bad_date", "applied_on"],
      [3, "not_listed", "stage_reached"],
      [4, "empty_name", null],
      [5, "outcome_before_applied", "outcome_on"],
      [6, "offer_needs_offer_stage", "stage_reached"],
      [7, "not_listed", "channel"],
    ]);
  });

  it("refuses a file with more rows than one import stores, naming no row", () => {
    const row = "Acme,Engineer,2026-01-02,applied,open,,,";
    const text = [HEADER, ...Array.from({ length: MAX_TRACKER_ROWS + 1 }, () => row)].join("\n");
    expect(parseTrackerProblems(text)).toEqual({
      ok: false,
      error: [
        {
          line: 0,
          code: "too_many_rows",
          column: null,
          position: null,
          problem: "more than 5000 rows in the file",
        },
      ],
    });
  });

  it("says a file with no rows has none", () => {
    expect(parseTrackerProblems(`${HEADER}\n`)).toEqual({
      ok: false,
      error: [
        { line: 0, code: "no_rows", column: null, position: null, problem: "no rows in the file" },
      ],
    });
  });
});
