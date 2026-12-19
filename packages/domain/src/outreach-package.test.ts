import { describe, expect, it } from "vitest";
import {
  guessAddress,
  normalizeAddress,
  outreachContentSha256,
  outreachSubject,
  parseOutreachPackage,
  statusOfSource,
} from "./outreach-package.js";

// The outreach package (NS-538, ADR-0085). Invented people and example.com addresses only.
const TARGET = "33333333-3333-4333-8333-333333333333";
const pkg = {
  targetId: TARGET,
  to: "dana.quill@initech.example",
  subject: "About the Backend Engineer role",
  body: "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
  cites: ["atom-1"],
};

describe("parseOutreachPackage (NS-538)", () => {
  it("accepts a package with an address, a subject, a body and its cites", () => {
    expect(parseOutreachPackage(pkg)).toEqual({ ok: true, value: pkg });
  });

  it("refuses a subject with a line break, which could add a mail header", () => {
    const parsed = parseOutreachPackage({ ...pkg, subject: "Hi\r\nBcc: someone@example.com" });
    expect(parsed).toEqual({ ok: false, error: { kind: "InvalidOutreach", fields: ["subject"] } });
  });

  it("refuses an address with two @ signs or a space, and a note with no cites", () => {
    const fields = [
      parseOutreachPackage({ ...pkg, to: "a@b@example.com" }),
      parseOutreachPackage({ ...pkg, to: "a b@example.com" }),
      parseOutreachPackage({ ...pkg, cites: [] }),
    ].map((p) => (p.ok ? null : p.error.fields));
    expect(fields).toEqual([["to"], ["to"], ["cites"]]);
  });
});

describe("outreach hashes and subjects (NS-538)", () => {
  it("hashes what reaches the draft, not its cites", () => {
    const a = outreachContentSha256(pkg);
    expect([
      a === outreachContentSha256({ ...pkg, cites: ["atom-2"] }),
      a === outreachContentSha256({ ...pkg, to: "other@initech.example" }),
      a.length,
    ]).toEqual([true, false, 64]);
  });

  it("names the Gate subject by the target's id only", () => {
    expect(outreachSubject(TARGET)).toBe(`outreach:${TARGET}`);
  });
});

describe("addresses (NS-538, ADR-0085)", () => {
  it("calls only a pattern a guess", () => {
    expect(["paul", "company_mail", "pattern"].map((s) => statusOfSource(s as never))).toEqual([
      "verified",
      "verified",
      "pattern_guess",
    ]);
  });

  it("stores an address lower-cased, and refuses one a mail header could misread", () => {
    expect([
      normalizeAddress("  Dana.Quill@Initech.example "),
      normalizeAddress("x@a.example>,y@b.example"),
      normalizeAddress('"Dana" <dana@initech.example>'),
      normalizeAddress("dana@localhost"),
    ]).toEqual(["dana.quill@initech.example", null, null, null]);
  });

  it("guesses first.last at the company's domain from plain names only", () => {
    expect([
      guessAddress("Dana", "Quill", "Initech.example"),
      guessAddress("Zoë", "Quill", "initech.example"),
      guessAddress("Mary Ann", "Lee", "initech.example"),
      guessAddress("Dana", "Quill", "not a domain"),
    ]).toEqual(["dana.quill@initech.example", null, null, null]);
  });
});
