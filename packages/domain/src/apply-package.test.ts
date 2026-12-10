import { describe, expect, it } from "vitest";
import {
  APPLY_ATS,
  type ApplicationPackage,
  adapterKindOf,
  coverLetterFileName,
  DETERMINISTIC_ADAPTER_ATS,
  extraFileName,
  packageSha256,
  packageSubject,
  parsePackage,
} from "./apply-package.js";

const pkg: ApplicationPackage = {
  packageId: "11111111-1111-4111-8111-111111111111",
  applicationId: "22222222-2222-4222-8222-222222222222",
  ats: "greenhouse",
  postingId: "4001",
  applyUrl: "https://boards.greenhouse.io/examplecorp/jobs/4001",
  contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
  resume: { fileName: "resume.pdf", sha256: "a".repeat(64) },
  coverLetter: null,
  fields: { question_1: "Yes", question_2: ["Remote"] },
};

describe("parsePackage", () => {
  it("accepts a complete package", () => {
    expect(parsePackage(pkg)).toEqual({ ok: true, value: pkg });
  });

  it("refuses a plain-http apply URL and names the field", () => {
    expect(parsePackage({ ...pkg, applyUrl: "http://boards.greenhouse.io/x" })).toEqual({
      ok: false,
      error: { kind: "InvalidPackage", fields: ["applyUrl"] },
    });
  });

  it("refuses an ATS without an adapter", () => {
    expect(parsePackage({ ...pkg, ats: "workday" })).toEqual({
      ok: false,
      error: { kind: "InvalidPackage", fields: ["ats"] },
    });
  });
});

describe("extra files (#794 item 11)", () => {
  const file = (field: string) => ({ field, file: { fileName: "f.pdf", sha256: "b".repeat(64) } });

  it("accepts up to five, one per field", () => {
    const five = ["q1", "q2", "q3", "q4", "q5"].map(file);
    expect(parsePackage({ ...pkg, extraFiles: five }).ok).toBe(true);
  });

  it("refuses two files for one field, an empty list and a sixth file, naming the field", () => {
    const refused = [
      [file("q1"), file("q1")],
      [],
      ["q1", "q2", "q3", "q4", "q5", "q6"].map(file),
    ].map((extraFiles) => {
      const r = parsePackage({ ...pkg, extraFiles });
      return r.ok ? "accepted" : r.error.fields;
    });
    expect(refused).toEqual([["extraFiles"], ["extraFiles"], ["extraFiles"]]);
  });

  it("leaves a package without them hashing as it always did", () => {
    // The hash of this fixture under main's code, before extra files existed.
    const before = "ab4d5996d0a2e2e77432337cfc7bdecd796512c98ecfbb9ce31de6a9dad1a18a";
    expect([packageSha256(pkg), packageSha256({ ...pkg, extraFiles: undefined })]).toEqual([
      before,
      before,
    ]);
    expect(packageSha256({ ...pkg, extraFiles: [file("q1")] })).not.toBe(packageSha256(pkg));
  });

  it("names a file by its number after Paul, never by the employer's label", () => {
    expect(extraFileName({ firstName: "Ada", lastName: "Example" }, 2)).toBe(
      "Ada-Example-file-2.pdf",
    );
  });
});

describe("packageSha256", () => {
  it("is the same whatever order the keys were written in", () => {
    const reordered = {
      fields: { question_2: ["Remote"], question_1: "Yes" },
      coverLetter: null,
      resume: { sha256: "a".repeat(64), fileName: "resume.pdf" },
      contact: { phone: null, email: "ada@example.com", lastName: "Example", firstName: "Ada" },
      applyUrl: pkg.applyUrl,
      postingId: "4001",
      ats: "greenhouse" as const,
      applicationId: pkg.applicationId,
      packageId: pkg.packageId,
    };
    expect(packageSha256(reordered)).toBe(packageSha256(pkg));
  });

  it("changes when any answer changes", () => {
    const edited = { ...pkg, fields: { ...pkg.fields, question_1: "No" } };
    expect(packageSha256(edited)).not.toBe(packageSha256(pkg));
  });

  it("is 64 hex characters", () => {
    expect(packageSha256(pkg)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("packageSubject", () => {
  it("names the package, not the job", () => {
    expect(packageSubject(pkg)).toBe("application_package:11111111-1111-4111-8111-111111111111");
  });
});

describe("adapterKindOf", () => {
  it("pins the deterministic adapters to exactly these four, apart from the package schema's list", () => {
    expect(DETERMINISTIC_ADAPTER_ATS).toEqual(["greenhouse", "lever", "ashby", "smartrecruiters"]);
  });

  it("reads every ATS with a deterministic adapter as known", () => {
    expect(APPLY_ATS.map(adapterKindOf)).toEqual(["known", "known", "known", "known"]);
  });

  it("reads the general filler, an unknown ATS and an empty name as generic", () => {
    expect(["generic", "workday", "icims", ""].map(adapterKindOf)).toEqual([
      "generic",
      "generic",
      "generic",
      "generic",
    ]);
  });

  it("reads object property names and case variants as generic, never known", () => {
    expect(
      ["__proto__", "constructor", "toString", "Greenhouse", " lever"].map(adapterKindOf),
    ).toEqual(["generic", "generic", "generic", "generic", "generic"]);
  });
});

describe("coverLetterFileName (NS-390)", () => {
  it("names Paul's cover letter after him, by the resume's rule", () => {
    expect([
      coverLetterFileName({ firstName: "Renée", lastName: "O'Neil" }),
      coverLetterFileName({ firstName: "", lastName: "Test" }),
    ]).toEqual(["Renee-O-Neil-cover-letter.pdf", "cover-letter.pdf"]);
  });
});
