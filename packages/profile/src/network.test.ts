import { describe, expect, it } from "vitest";
import {
  connectedDate,
  keptDomain,
  MAX_NETWORK_ROWS,
  networkCompanyKey,
  parseNetwork,
  workDomain,
} from "./network.js";

// Synthetic exports only: invented people at invented companies (the repo is public).
const LINKEDIN = [
  "Notes:",
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Quill,https://www.linkedin.com/in/ada-quill,ada@initech.example,Initech Inc.,Staff Engineer,15 Mar 2021",
  "Bo,Rook,https://www.linkedin.com/in/bo-rook,,Globex,Recruiter,02 Jan 2024",
  "Cy,Noone,https://www.linkedin.com/in/cy-noone,,,,10 Oct 2020",
].join("\r\n");

const CONTACTS = [
  "Name,Given Name,Family Name,E-mail 1 - Value,Organization 1 - Name,Organization 1 - Title,Phone 1 - Value",
  "Dee Park,Dee,Park,dee@umbrella.example ::: dee.park@home.example,Umbrella,Designer,555-0100",
  "Eli Moss,Eli,Moss,,,,555-0101",
].join("\n");

describe("parseNetwork (NS-531)", () => {
  it("reads LinkedIn's export after its notes lines, keeping only what a match needs", () => {
    const parsed = parseNetwork(LINKEDIN);
    expect(parsed).toMatchObject({ ok: true, kind: "linkedin", skipped: 1 });
    expect(parsed.ok && parsed.people).toEqual([
      {
        firstName: "Ada",
        lastName: "Quill",
        company: "Initech Inc.",
        companyKey: "initech",
        title: "Staff Engineer",
        connectedOn: "2021-03-15",
        emailDomain: "initech.example",
      },
      {
        firstName: "Bo",
        lastName: "Rook",
        company: "Globex",
        companyKey: "globex",
        title: "Recruiter",
        connectedOn: "2024-01-02",
        emailDomain: null,
      },
    ]);
  });

  it("never keeps a profile link, a full email address or a phone number", () => {
    const parsed = parseNetwork(CONTACTS);
    const kept = JSON.stringify(parsed);
    expect([
      kept.includes("linkedin.com"),
      kept.includes("@"),
      kept.includes("555-01"),
      kept.includes("home.example"),
    ]).toEqual([false, false, false, false]);
  });

  it("reads a contacts export by its column names, and leaves out a person with nothing to match", () => {
    const parsed = parseNetwork(CONTACTS);
    expect(parsed).toMatchObject({ ok: true, kind: "contacts", skipped: 1 });
    expect(parsed.ok && parsed.people).toEqual([
      {
        firstName: "Dee",
        lastName: "Park",
        company: "Umbrella",
        companyKey: "umbrella",
        title: "Designer",
        connectedOn: null,
        emailDomain: "umbrella.example",
      },
    ]);
  });

  it("leaves out a person with no name rather than refusing the file", () => {
    const parsed = parseNetwork("Name,Company\n,Initech\nAna Ruiz,Initech\n");
    expect(parsed.ok && [parsed.people.length, parsed.skipped]).toEqual([1, 1]);
  });

  it("uses the Name column when the first and last name columns are empty", () => {
    const parsed = parseNetwork("Name,Given Name,Family Name,Company\nAna Ruiz,,,Initech\n");
    expect(parsed.ok && parsed.people.map((p) => [p.firstName, p.lastName])).toEqual([
      ["Ana", "Ruiz"],
    ]);
  });

  it("splits a single Name column into first and last names", () => {
    const parsed = parseNetwork("Name,Company\nMary Ann Lee,Initech\n");
    expect(parsed.ok && parsed.people.map((p) => [p.firstName, p.lastName])).toEqual([
      ["Mary Ann", "Lee"],
    ]);
  });

  it("refuses the whole file for one bad row, naming the line, column and code but never the value", () => {
    const long = "x".repeat(201);
    const text = `${LINKEDIN}\r\nGus,Ng,u,,Hooli,${long},01 Feb 2022\r\nFay,Lu,u,,Hooli,Engineer,Feb 30 2022`;
    expect(parseNetwork(text)).toEqual({
      ok: false,
      problems: [
        { line: 8, code: "too_long", column: "title" },
        { line: 9, code: "bad_date", column: "connected_on" },
      ],
    });
  });

  it("counts lines inside a quoted field, so the line named is the line in the file", () => {
    const text = `Name,Company,Job Title\n"Ana Ruiz","Initech","Lead\nEngineer"\nBo Li,Globex,${"x".repeat(201)}\n`;
    expect(parseNetwork(text)).toEqual({
      ok: false,
      problems: [{ line: 4, code: "too_long", column: "title" }],
    });
  });

  it("counts an old-style line end inside a quoted field too", () => {
    const text = `Name,Company,Job Title\n"Ana Ruiz","Initech","Lead\rEngineer"\nBo Li,Globex,${"x".repeat(201)}\n`;
    expect(parseNetwork(text)).toEqual({
      ok: false,
      problems: [{ line: 4, code: "too_long", column: "title" }],
    });
  });

  it("refuses a field far longer than a name, company or title", () => {
    const text = `Name,Company\nAna Ruiz,${"x".repeat(201)}\n`;
    expect(parseNetwork(text)).toEqual({
      ok: false,
      problems: [{ line: 2, code: "too_long", column: "company" }],
    });
  });

  it("refuses a file that is neither export", () => {
    expect(parseNetwork("Date,Amount\n2026-01-01,4\n")).toEqual({
      ok: false,
      problems: [{ line: null, code: "unknown_format", column: null }],
    });
  });

  it("refuses an unclosed quote, a file with no people and one over the row cap", () => {
    const over = `Name,Company\n${"A B,Initech\n".repeat(MAX_NETWORK_ROWS + 1)}`;
    expect(
      [
        parseNetwork('Name,Company\n"Ana,Initech\n'),
        parseNetwork("Name,Company\n"),
        parseNetwork(over),
      ].map((p) => (p.ok ? "ok" : p.problems[0]?.code)),
    ).toEqual(["unclosed_quote", "no_rows", "too_many_rows"]);
  });

  it("gives the same file the same hash, so importing it again changes nothing", () => {
    const a = parseNetwork(LINKEDIN);
    const b = parseNetwork(LINKEDIN);
    expect(a.ok && b.ok && a.sha256 === b.sha256 && a.sha256.length).toBe(64);
  });
});

describe("the pieces of a row (NS-531)", () => {
  it("reads LinkedIn's connected date and refuses a day that doesn't exist", () => {
    expect(["15 Mar 2021", "", "31 Feb 2021", "2021-03-15"].map(connectedDate)).toEqual([
      "2021-03-15",
      null,
      "bad",
      "bad",
    ]);
  });

  it("keeps only the domain of an email's first address", () => {
    expect(
      ["a@initech.example", "a@initech.example ::: b@home.example", "not an email", ""].map(
        workDomain,
      ),
    ).toEqual(["initech.example", "initech.example", null, null]);
  });

  it("drops a freemail or shared domain, which says nothing about where someone works", () => {
    expect(["initech.example", "gmail.com", "outlook.com", "not a domain"].map(keptDomain)).toEqual(
      ["initech.example", null, null, null],
    );
  });

  it("matches company names the way the employment check does", () => {
    expect(["Initech, Inc.", "INITECH", "Initech LLC", "!!!", null].map(networkCompanyKey)).toEqual(
      ["initech", "initech", "initech", null, null],
    );
  });
});
