import { APPLY_ATS, DETERMINISTIC_ADAPTER_ATS, greenhouseSelectionId } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { shownText } from "./adapters/adapter.js";
import { ADAPTER_ATS, adapterFor, hostAllowed } from "./adapters/index.js";
import { MAX_SHOWN_CHARS, shownWords } from "./browser/driver.js";
import { mapPackage } from "./map.js";
import { CONFIRMATIONS, COVER, FORMS, makePackage, sha } from "./test/fixtures.js";

describe.each(APPLY_ATS)("the %s adapter", (ats) => {
  const adapter = adapterFor(ats);

  it("maps the package onto every required field of its form", () => {
    const result = mapPackage(adapter, FORMS[ats], makePackage(ats));
    expect(result.ok).toBe(true);
  });

  it("recognizes its confirmation page", () => {
    expect(adapter.isConfirmation(CONFIRMATIONS[ats])).toBe(true);
  });

  it("does not take the application form for a confirmation", () => {
    expect(
      adapter.isConfirmation({ url: makePackage(ats).applyUrl, visibleText: "Submit application" }),
    ).toBe(false);
  });

  it("allows its own apply URL", () => {
    expect(hostAllowed(adapter, makePackage(ats).applyUrl)).toBe(true);
  });

  it("refuses an apply URL on another host", () => {
    expect(hostAllowed(adapter, "https://apply.example.com/jobs/4001")).toBe(false);
  });

  it("reads the posting id from its own apply URL", () => {
    const pkg = makePackage(ats);
    expect(adapter.postingIdOf(new URL(pkg.applyUrl).pathname)).toBe(pkg.postingId);
  });

  it("finds no posting id in a board's front page", () => {
    expect(adapter.postingIdOf("/examplecorp")).toBe(null);
  });

  it("names a required field the package leaves empty", () => {
    const required = FORMS[ats].find((f) => f.required && f.name in makePackage(ats).fields);
    if (!required) throw new Error("fixture has no required custom field");
    const fields = { ...makePackage(ats).fields };
    delete fields[required.name];
    expect(mapPackage(adapter, FORMS[ats], makePackage(ats, { fields }))).toEqual({
      ok: false,
      error: { kind: "unmapped_required", fields: [required.name] },
    });
  });

  it("calls the form changed when the package fills a field the form no longer has", () => {
    const fields = { ...makePackage(ats).fields, question_9999: "Yes" };
    expect(mapPackage(adapter, FORMS[ats], makePackage(ats, { fields }))).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["question_9999"] },
    });
  });
});

describe("mapPackage", () => {
  const greenhouse = adapterFor("greenhouse");

  it("fills Greenhouse's standard fields from the contact block and plans the resume upload", () => {
    const result = mapPackage(greenhouse, FORMS.greenhouse, makePackage("greenhouse"));
    expect(result.ok && result.value).toEqual({
      fills: [
        { field: "first_name", value: "Ada" },
        { field: "last_name", value: "Example" },
        { field: "email", value: "ada@example.com" },
        { field: "question_1001", value: "Yes" },
        { field: "question_1002", value: "Synthetic answer for a test." },
      ],
      files: [{ field: "resume", kind: "resume" }],
    });
  });

  it("passes the approved checkbox identity to the driver and refuses unbound selections", () => {
    const name = "question_123[]";
    const options = ["Option A", "Option B"];
    const form = [
      ...FORMS.greenhouse,
      { name, type: "checkbox" as const, required: true, options },
    ];
    const original = makePackage("greenhouse");
    const pkg = { ...original, fields: { ...original.fields, [name]: ["Option A"] } };
    expect(mapPackage(greenhouse, form, pkg).ok).toBe(false);
    const id = greenhouseSelectionId(name, "Choose", options);
    const result = mapPackage(greenhouse, form, { ...pkg, selectionIds: { [name]: id } });
    expect(result.ok && result.value.fills.at(-1)).toEqual({
      field: name,
      value: ["Option A"],
      selectionId: id,
    });
  });

  it("joins first and last name into Lever's one name field", () => {
    const result = mapPackage(adapterFor("lever"), FORMS.lever, makePackage("lever"));
    expect(result.ok && result.value.fills[0]).toEqual({ field: "name", value: "Ada Example" });
  });

  it("refuses a choice that is not one of the field's options", () => {
    const pkg = makePackage("greenhouse", {
      fields: { question_1001: "Maybe", question_1002: "x" },
    });
    expect(mapPackage(greenhouse, FORMS.greenhouse, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["question_1001"] },
    });
  });

  it("never lets the field map override a standard field", () => {
    const pkg = makePackage("greenhouse", {
      fields: { ...makePackage("greenhouse").fields, email: "other@example.com" },
    });
    expect(mapPackage(greenhouse, FORMS.greenhouse, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["email"] },
    });
  });

  it("plans a cover letter upload where the ATS takes one", () => {
    const pkg = makePackage("greenhouse", {
      coverLetter: { fileName: "cover.pdf", sha256: sha(COVER) },
    });
    const result = mapPackage(greenhouse, FORMS.greenhouse, pkg);
    expect(result.ok && result.value.files).toEqual([
      { field: "resume", kind: "resume" },
      { field: "cover_letter", kind: "coverLetter" },
    ]);
  });

  it("plans each file Paul added into its own upload field (#794 item 11)", () => {
    const form = [
      ...FORMS.greenhouse,
      { name: "question_7", type: "file" as const, required: true },
    ];
    const pkg = makePackage("greenhouse", {
      extraFiles: [
        { field: "question_7", file: { fileName: "Ada-Example-file-1.pdf", sha256: sha(COVER) } },
      ],
    });
    const result = mapPackage(greenhouse, form, pkg);
    expect(result.ok && result.value.files).toEqual([
      { field: "resume", kind: "resume" },
      { field: "question_7", kind: "extra", index: 0 },
    ]);
  });

  it("refuses an added file for a field the form doesn't show as an upload, or one the adapter fills", () => {
    const extra = (field: string) =>
      makePackage("greenhouse", {
        extraFiles: [{ field, file: { fileName: "Ada-Example-file-1.pdf", sha256: sha(COVER) } }],
      });
    expect(
      ["question_404", "question_1002", "resume", "email"].map((field) => {
        const r = mapPackage(greenhouse, FORMS.greenhouse, extra(field));
        return r.ok ? "planned" : r.error;
      }),
    ).toEqual([
      { kind: "form_changed", fields: ["question_404"] },
      { kind: "form_changed", fields: ["question_1002"] },
      { kind: "form_changed", fields: ["resume"] },
      { kind: "form_changed", fields: ["email"] },
    ]);
  });

  it("fills SmartRecruiters' standard fields and its phone only when given (NS-173)", () => {
    const sr = adapterFor("smartrecruiters");
    const pkg = makePackage("smartrecruiters", {
      contact: {
        firstName: "Ada",
        lastName: "Example",
        email: "ada@example.com",
        phone: "+1 555 0100",
      },
    });
    const result = mapPackage(sr, FORMS.smartrecruiters, pkg);
    expect(result.ok && result.value.fills).toEqual([
      { field: "firstName", value: "Ada" },
      { field: "lastName", value: "Example" },
      { field: "email", value: "ada@example.com" },
      { field: "phoneNumber", value: "+1 555 0100" },
      { field: "screening[q1]", value: "Yes" },
    ]);
  });

  it("reads a SmartRecruiters posting id with or without its title slug", () => {
    const sr = adapterFor("smartrecruiters");
    expect([
      sr.postingIdOf("/ExampleCorp/7440001234567"),
      sr.postingIdOf("/ExampleCorp/7440001234567-backend-engineer"),
      sr.postingIdOf("/ExampleCorp/backend-engineer"),
      sr.postingIdOf("/ExampleCorp/07440001234567"),
    ]).toEqual(["7440001234567", "7440001234567", null, null]);
  });

  it("takes Ashby's success words only on the posting's application page, never its overview", () => {
    const ab = adapterFor("ashby");
    const page = "https://jobs.ashbyhq.com/examplecorp/0b0b0b0b-0000-4000-8000-000000000003";
    const words = "Success. Your application was successfully submitted.";
    expect([
      ab.isConfirmation({ url: `${page}/application`, visibleText: words }),
      ab.isConfirmation({ url: page, visibleText: words }),
    ]).toEqual([true, false]);
  });

  it("doesn't take a SmartRecruiters job page whose description thanks applicants for a confirmation", () => {
    const sr = adapterFor("smartrecruiters");
    expect(
      sr.isConfirmation({
        url: "https://jobs.smartrecruiters.com/ExampleCorp/7440001234567-backend-engineer",
        visibleText: "About the role. Thank you for applying!",
      }),
    ).toBe(false);
  });

  it("calls the form changed when a cover letter has nowhere to go", () => {
    const pkg = makePackage("lever", {
      coverLetter: { fileName: "cover.pdf", sha256: sha(COVER) },
    });
    expect(mapPackage(adapterFor("lever"), FORMS.lever, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["coverLetter"] },
    });
  });
});

describe("Greenhouse's confirmation check (NS-387)", () => {
  const gh = adapterFor("greenhouse");
  const formUrl = "https://boards.greenhouse.io/examplecorp/jobs/4001";
  const doneUrl = `${formUrl}/confirmation`;

  it("doesn't take a form page whose text thanks applicants for a confirmation", () => {
    expect(
      gh.isConfirmation({
        url: formUrl,
        visibleText: "Thank you for applying to Example Corp.",
      }),
    ).toBe(false);
  });

  it("doesn't take the confirmation path when its shown words have no thanks", () => {
    expect(gh.isConfirmation({ url: doneUrl, visibleText: "Please fix the errors below." })).toBe(
      false,
    );
  });

  it("takes the confirmation path with the thanks in the page's visible text", () => {
    expect(
      gh.isConfirmation({
        url: doneUrl,
        visibleText: "Thank you for\n applying.",
      }),
    ).toBe(true);
  });
});

describe("shownText (NS-395)", () => {
  it("lower-cases the shown words and folds their whitespace", () => {
    expect(shownText("Thank  you\n\tfor APPLYING")).toBe("thank you for applying");
  });
});

describe("shownWords (NS-395)", () => {
  it("reads an answer that isn't a string as no words", () => {
    expect([shownWords(undefined), shownWords(42), shownWords({ toString: () => "hi" })]).toEqual([
      "",
      "",
      "",
    ]);
  });

  it("keeps at most 200,000 characters of a long page", () => {
    expect(shownWords("a".repeat(MAX_SHOWN_CHARS + 10)).length).toBe(200_000);
  });
});

describe("the Gate's deterministic adapters", () => {
  it("are exactly the ATSs this gateway has an adapter for", () => {
    expect([...DETERMINISTIC_ADAPTER_ATS].sort()).toEqual([...ADAPTER_ATS].sort());
  });
});
