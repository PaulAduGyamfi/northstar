import { describe, expect, it } from "vitest";
import { attachMessage, downloadLabel, downloadsOf, type FillFile, filesOf } from "./attach.js";

// The attach's plain parts (NS-523, ADR-0083): what the popup accepts from the match and what it
// says. Synthetic files only.

const RESUME: FillFile = {
  role: "resume",
  fileName: "Jo-Example-resume.pdf",
  sha256: "a".repeat(64),
  byteSize: 8,
  contentType: "application/pdf",
  base64: "JVBERi0xLjc=",
};
const LETTER: FillFile = {
  ...RESUME,
  role: "cover_letter",
  fileName: "Jo-Example-cover-letter.pdf",
  sha256: "c".repeat(64),
};

describe("filesOf", () => {
  it("keeps well-formed files, one per role", () => {
    expect(filesOf({ files: [LETTER, RESUME] })).toEqual([RESUME, LETTER]);
  });

  it.each([
    ["an unknown role", { ...RESUME, role: "portfolio" }],
    ["a bad hash", { ...RESUME, sha256: "nothex" }],
    ["an empty name", { ...RESUME, fileName: "" }],
    ["a type that isn't a document", { ...RESUME, contentType: "text/html" }],
    ["a size over 5 MiB", { ...RESUME, byteSize: 5 * 1024 * 1024 + 1 }],
    ["no bytes", { ...RESUME, base64: "" }],
  ])("leaves out a file with %s", (_kind, file) => {
    expect(filesOf({ files: [file] })).toEqual([]);
  });

  it("leaves a role out entirely when the answer names two files for it", () => {
    expect(filesOf({ files: [RESUME, { ...RESUME, sha256: "b".repeat(64) }] })).toEqual([]);
  });

  it("finds nothing in an answer without files", () => {
    expect([filesOf({}), filesOf(null), filesOf({ files: "x" })]).toEqual([[], [], []]);
  });
});

describe("what the popup says and offers", () => {
  it("says what was attached and offers the rest for download", () => {
    const result = {
      moved: false,
      results: [
        { role: "resume" as const, outcome: "attached" as const },
        { role: "cover_letter" as const, outcome: "refused" as const },
      ],
    };
    expect([
      attachMessage(result, [RESUME, LETTER]),
      downloadsOf(result, [RESUME, LETTER]),
    ]).toEqual([
      " Your resume is attached: check before you submit. Northstar couldn't add your cover letter here: download it below and add it yourself.",
      [LETTER],
    ]);
  });

  it("offers every file when nothing could be attached", () => {
    expect([attachMessage(null, [RESUME]), downloadsOf(null, [RESUME])]).toEqual([
      " Northstar couldn't add your resume here: download it below and add it yourself.",
      [RESUME],
    ]);
  });

  it("says them for two files Paul adds himself", () => {
    expect(attachMessage(null, [RESUME, LETTER])).toBe(
      " Northstar couldn't add your resume or cover letter here: download them below and add them yourself.",
    );
  });

  it("names each download plainly", () => {
    expect([downloadLabel(RESUME), downloadLabel(LETTER)]).toEqual([
      "Download your resume for this job",
      "Download your cover letter for this job",
    ]);
  });
});
