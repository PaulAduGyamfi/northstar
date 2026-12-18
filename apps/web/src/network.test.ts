import { describe, expect, it } from "vitest";
import {
  fileProblem,
  forgotWords,
  howKnown,
  listLine,
  moreLine,
  type Person,
  personRole,
  problemWords,
  resultLines,
  warmLines,
} from "./network";

// "People you know" (NS-531): the words, from synthetic people only.
const ada: Person = {
  id: "p1",
  firstName: "Ada",
  lastName: "Quill",
  company: "Initech",
  title: "Staff Engineer",
  kind: "linkedin",
  connectedOn: "2021-03-15",
};

describe("network words (NS-531)", () => {
  it("says how Paul knows someone, with the month they connected", () => {
    expect([
      howKnown(ada),
      howKnown({ ...ada, connectedOn: null }),
      howKnown({ ...ada, kind: "contacts" }),
    ]).toEqual(["LinkedIn connection since Mar 2021", "LinkedIn connection", "In your contacts"]);
  });

  it("gives a person's role from whatever the export had", () => {
    expect([
      personRole(ada),
      personRole({ ...ada, title: null }),
      personRole({ ...ada, company: null, title: null }),
    ]).toEqual(["Staff Engineer at Initech", "Initech", null]);
  });

  it("asks for a referral first, and says when Paul worked there too", () => {
    expect(warmLines({ people: [ada], total: 1, workedThere: true }, "Initech")).toEqual([
      "You know 1 person at Initech. Ask one of them to refer you before you apply.",
      "You worked at Initech too, so they may know your work.",
    ]);
  });

  it("says how many are shown when there are more than the card holds", () => {
    expect(warmLines({ people: [ada], total: 12, workedThere: false }, null)).toEqual([
      "You know 12 people at this company. Ask one of them to refer you before you apply.",
      "Showing 1 of them.",
    ]);
  });

  it("names a list by what it is, its count and the day it was added", () => {
    expect(
      listLine({ kind: "linkedin", people: 1204, skipped: 3, importedAt: "2026-12-18T10:00:00Z" }),
    ).toBe("LinkedIn connections: 1,204 people, added Dec 18, 2026.");
  });

  it("names a refused file's problems by line and column, never by value", () => {
    expect(
      resultLines({
        outcome: "refused",
        kind: null,
        people: 0,
        skipped: 0,
        problems: [
          { line: 8, code: "no_name", column: "name" },
          { line: 9, code: "bad_date", column: "connected_on" },
        ],
        moreProblems: 2,
      }),
    ).toEqual([
      "Nothing was added. Fix these lines in the file, then add it again.",
      "Line 8: there is no name.",
      "Line 9: the date you connected isn't a date.",
      "And 2 more problems.",
    ]);
  });

  it("says what was added and what was left out", () => {
    expect(
      resultLines({
        outcome: "imported",
        kind: "contacts",
        people: 40,
        skipped: 2,
        problems: [],
        moreProblems: 0,
      }),
    ).toEqual([
      "Added 40 people from your contacts.",
      "Left out 2 people with no company, so no match was possible.",
    ]);
  });

  it("has words for every problem code", () => {
    const codes = [
      "unknown_format",
      "unclosed_quote",
      "no_rows",
      "too_many_rows",
      "no_name",
      "bad_date",
      "too_long",
    ] as const;
    expect(
      codes.map((code) => problemWords({ line: 2, code, column: "company" }).length > 0),
    ).toEqual(codes.map(() => true));
  });

  it("says what forgetting did", () => {
    expect([forgotWords(3), forgotWords(1), forgotWords(0), forgotWords(null)]).toEqual([
      "Forgot 3 people.",
      "Forgot 1 person.",
      "There was no one to forget.",
      "Nothing was forgotten. Try again in a minute.",
    ]);
  });

  it("checks a file before sending it", () => {
    expect([
      fileProblem({ name: "Connections.csv", size: 10 }),
      fileProblem({ name: "Connections.xlsx", size: 10 }),
      fileProblem({ name: "big.csv", size: 7_000_000 }),
    ]).toEqual([
      null,
      "Pick a file whose name ends in .csv.",
      "That file is too big for a list of people.",
    ]);
  });

  it("counts the people not shown", () => {
    expect([moreLine(10, 14), moreLine(3, 3)]).toEqual(["And 4 more people.", null]);
  });
});
