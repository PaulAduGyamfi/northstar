import { describe, expect, it } from "vitest";
import {
  fieldListSha256,
  type GenericApplicationPackage,
  type GenericField,
  type GenericFormPage,
  genericPackageSha256,
  parseGenericPackage,
} from "./generic-package.js";

const page: GenericFormPage = {
  actionHost: "careers.example.com",
  method: "post",
  fields: [
    {
      locator: "first_name",
      kind: "text",
      required: true,
      label: "First name",
      options: [],
      maxLength: 100,
    },
    {
      locator: "authorized",
      kind: "select",
      required: true,
      label: "Are you authorized to work in the United States?",
      options: ["Yes", "No"],
      maxLength: null,
    },
  ],
};

const [first, second] = page.fields as [GenericField, GenericField];
type Mapped = GenericApplicationPackage["firstPage"]["fields"][number];

const pkg: GenericApplicationPackage = {
  packageId: "11111111-1111-4111-8111-111111111111",
  applicationId: "22222222-2222-4222-8222-222222222222",
  ats: "generic",
  applyUrl: "https://careers.example.com/jobs/42/apply",
  contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
  resume: { fileName: "resume.pdf", sha256: "a".repeat(64) },
  firstPage: {
    fieldListSha256: fieldListSha256(page),
    fields: [
      { locator: "first_name", key: "contact.firstName", optionIndex: null, value: "Ada" },
      {
        locator: "authorized",
        key: "setting:work_authorization:united states",
        optionIndex: 0,
        value: "Yes",
      },
    ],
  },
  laterPageValues: [{ key: "file:resume", value: "resume.pdf" }],
};

describe("parseGenericPackage", () => {
  it("accepts a package that maps the first page and lists later-page values", () => {
    expect(parseGenericPackage(pkg)).toEqual({ ok: true, value: pkg });
  });

  it("refuses any ATS but generic, so a deterministic adapter's name can't ride along", () => {
    expect(parseGenericPackage({ ...pkg, ats: "greenhouse" })).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: ["ats"] },
    });
  });

  it("refuses an apply URL that isn't https", () => {
    expect(parseGenericPackage({ ...pkg, applyUrl: "http://careers.example.com/apply" })).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: ["applyUrl"] },
    });
  });

  it("refuses a value key that isn't one of the approved kinds, naming the field not the value", () => {
    const bad = {
      ...pkg,
      firstPage: {
        ...pkg.firstPage,
        fields: [{ locator: "x", key: "free text from the page", optionIndex: null, value: "v" }],
      },
    };
    expect(parseGenericPackage(bad)).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: ["firstPage.fields.0.key"] },
    });
  });

  it("refuses two mapped fields with the same locator", () => {
    const field = pkg.firstPage.fields[0] as Mapped;
    const bad = { ...pkg, firstPage: { ...pkg.firstPage, fields: [field, field] } };
    expect(parseGenericPackage(bad)).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: ["firstPage.fields"] },
    });
  });

  it("refuses the same later-page key twice", () => {
    const value = { key: "file:resume", value: "resume.pdf" };
    expect(parseGenericPackage({ ...pkg, laterPageValues: [value, value] })).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: ["laterPageValues"] },
    });
  });

  it("refuses a key it doesn't know at the top level", () => {
    expect(parseGenericPackage({ ...pkg, fields: {} })).toEqual({
      ok: false,
      error: { kind: "InvalidGenericPackage", fields: [""] },
    });
  });
});

describe("fieldListSha256", () => {
  it("is the same for the same page", () => {
    expect(fieldListSha256(structuredClone(page))).toBe(fieldListSha256(page));
  });

  it("changes when a label, an option, the required flag, the method or the action host changes", () => {
    const base = fieldListSha256(page);
    const changed = [
      { ...page, actionHost: "elsewhere.example.com" },
      { ...page, method: "get" as const },
      { ...page, fields: [{ ...first, label: "Given name" }, second] },
      { ...page, fields: [first, { ...second, options: ["No", "Yes"] }] },
      { ...page, fields: [{ ...first, required: false }, second] },
    ].map(fieldListSha256);
    expect(changed.every((sha) => sha !== base)).toBe(true);
    expect(new Set(changed).size).toBe(changed.length);
  });
});

describe("genericPackageSha256", () => {
  it("changes when a resolved value changes, so an approval covers exactly what is typed", () => {
    const edited = structuredClone(pkg);
    const picked = edited.firstPage.fields[1] as Mapped;
    edited.firstPage.fields[1] = { ...picked, value: "No", optionIndex: 1 };
    expect(genericPackageSha256(edited)).not.toBe(genericPackageSha256(pkg));
  });

  it("changes when a later-page value is added", () => {
    const more = {
      ...pkg,
      laterPageValues: [...pkg.laterPageValues, { key: "contact.phone", value: "555-0100" }],
    };
    expect(genericPackageSha256(more)).not.toBe(genericPackageSha256(pkg));
  });
});
