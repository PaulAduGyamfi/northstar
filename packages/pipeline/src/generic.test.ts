import { randomUUID } from "node:crypto";
import {
  answerContentSha256,
  approvalSchema,
  type Db,
  decideApprovals,
  packagesWithCoverLetter,
  profileSchema,
  readGenericPackageView,
  readJobForm,
  readPackageCoverLetter,
  readPackageInputs,
  removeCoverLetter,
  requestApproval,
  requestGenericPackageApproval,
  reviewApplicationAnswer,
  saveApplicationAnswer,
  saveApprovedAnswer,
  saveJobForm,
  saveTailoredResume,
  schema,
  setAddress,
  setContact,
  setCoverLetter,
  setProfileSetting,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import {
  CandidateId,
  type ContactDetails,
  fieldAnswerId,
  type GenericField,
  type GenericFormPage,
  genericChoiceAnswerId,
  genericSelectionId,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BankEntry } from "./assemble.js";
import {
  buildGenericPackage,
  checkFieldMap,
  codePicks,
  type GenericBuildInput,
  genericDraftable,
  genericMissingSettings,
  type MapContext,
} from "./generic.js";
import { GENERIC_FORM_ATS, pageQuestions, storedPage } from "./generic-form-store.js";

// The general filler's map and package (NS-316 slice 8a): code's own picks, checkFieldMap's rules,
// and a built package the Gate files. Synthetic data only.

const CONTACT: ContactDetails = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: "+1 555 0100",
};
const RESUME = { fileName: "Test-Person-resume.pdf", sha256: "a".repeat(64) };

const field = (over: Partial<GenericField> & Pick<GenericField, "locator">): GenericField => ({
  kind: "text",
  required: true,
  label: null,
  options: [],
  maxLength: null,
  ...over,
});
const page = (...fields: GenericField[]): GenericFormPage => ({
  actionHost: "careers.example.com",
  method: "post",
  fields,
});

const bankEntry = (shortText: string, longText: string | null = null): BankEntry => ({
  answerId: randomUUID(),
  version: 1,
  shortText,
  longText,
});

function ctx(over: Partial<MapContext> = {}): MapContext {
  return {
    contact: CONTACT,
    resume: RESUME,
    settings: [{ field: "work_authorization", qualifier: "United States", value: "yes" }],
    bank: new Map(),
    company: "Example Corp",
    ...over,
  };
}

function build(p: GenericFormPage, over: Partial<GenericBuildInput> = {}) {
  return buildGenericPackage({
    packageId: "0193a3b4-0000-8000-8000-000000000001",
    applicationId: "0193a3b4-0000-8000-8000-000000000002",
    applyUrl: "https://careers.example.com/jobs/42/apply",
    page: p,
    ...ctx(),
    ...over,
  });
}

const AUTH_LABEL = "Are you legally authorized to work in the United States?";

describe("codePicks with checkFieldMap", () => {
  it("offers unanswered required choices for manual review only and maps the approved option", () => {
    const question = "Can you work in person five days a week?";
    const p = page(
      field({ locator: "onsite", kind: "radio_group", label: question, options: ["Yes", "No"] }),
    );
    expect(genericDraftable(p, ctx())).toEqual([]);
    const offered = genericDraftable(p, ctx(), true);
    expect(offered).toMatchObject([
      { fieldName: "onsite", question, options: ["Yes", "No"], thisApplication: true },
    ]);
    const withAnswer = ctx({
      fieldAnswers: new Map([
        ["onsite", { question, text: "No", canonicalId: offered[0]?.canonicalId ?? "" }],
      ]),
    });
    expect(checkFieldMap(p, codePicks(p, withAnswer), withAnswer).fields).toEqual([
      { locator: "onsite", key: { source: "this_application" }, value: "No", optionIndex: 1 },
    ]);
    const changed = page(
      field({ locator: "onsite", kind: "radio_group", label: question, options: ["No", "Yes"] }),
    );
    expect(checkFieldMap(changed, codePicks(changed, withAnswer), withAnswer).fields).toEqual([]);
  });

  // A Lever form's required "Stay Connected" box (NS-489): one checkbox Paul must tick himself.
  const ACK_LABEL = "Stay Connected | Please add our address to your safe sender list.";
  const ACK_OPTION = "I understand that next steps will be sent via email.";

  it("offers a required single checkbox for Paul's own answer and ticks it only once he chose it", () => {
    const p = page(
      field({
        locator: "cards[ack]",
        kind: "checkbox_group",
        label: ACK_LABEL,
        options: [ACK_OPTION],
      }),
    );
    // Nothing ticks it by itself: not code's own reading, and not without the page's manual list.
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).fields).toEqual([]);
    expect(genericDraftable(p, ctx())).toEqual([]);
    const offered = genericDraftable(p, ctx(), true);
    expect(offered).toMatchObject([
      {
        fieldName: "cards[ack]",
        question: ACK_LABEL,
        options: [ACK_OPTION],
        thisApplication: true,
      },
    ]);
    expect(offered[0]?.unavailableReason).toBeUndefined();
    const withAnswer = ctx({
      fieldAnswers: new Map([
        [
          "cards[ack]",
          { question: ACK_LABEL, text: ACK_OPTION, canonicalId: offered[0]?.canonicalId ?? "" },
        ],
      ]),
    });
    expect(checkFieldMap(p, codePicks(p, withAnswer), withAnswer).fields).toEqual([
      {
        locator: "cards[ack]",
        key: { source: "this_application" },
        value: ACK_OPTION,
        optionIndex: 0,
      },
    ]);
    // The shared package check takes it as Paul's own answer (the Gate's tests are in packages/db).
    const form = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "ln", label: "Last name" }),
      field({ locator: "email", label: "Email" }),
      ...p.fields,
    );
    const built = build(form, withAnswer);
    expect(built.ok ? null : built.error).toBeNull();
  });

  it("offers a long consent question that names a no-reply address (NS-490)", () => {
    const label =
      "Stay Connected | To ensure you receive status updates and interview invitations, please add no-reply@careers.example and the @example.com domain to your safe sender list and check your spam/junk folders regularly.";
    const p = page(
      field({ locator: "cards[ack]", kind: "checkbox_group", label, options: [ACK_OPTION] }),
    );
    expect(genericDraftable(p, ctx(), true)).toMatchObject([
      { fieldName: "cards[ack]", question: label, options: [ACK_OPTION], thisApplication: true },
    ]);
  });

  it("offers a group of several to tick, and never fills it from a pick-one answer (NS-498)", () => {
    const p = page(
      field({
        locator: "cards[langs]",
        kind: "checkbox_group",
        label: "Which languages do you use?",
        options: ["Python", "Java"],
      }),
    );
    const [offered] = genericDraftable(p, ctx(), true);
    expect(offered).toMatchObject({
      options: ["Python", "Java"],
      multiple: true,
      thisApplication: true,
      canonicalId: genericSelectionId("cards[langs]", "Which languages do you use?", [
        "Python",
        "Java",
      ]),
    });
    expect(offered?.unavailableReason).toBeUndefined();
    // Never to the drafter.
    expect(genericDraftable(p, ctx())).toEqual([]);
    const withAnswer = ctx({
      fieldAnswers: new Map([
        [
          "cards[langs]",
          {
            question: "Which languages do you use?",
            text: "Python",
            // Bound to this very option list, but as a pick of one.
            canonicalId: genericChoiceAnswerId("cards[langs]", "Which languages do you use?", [
              "Python",
              "Java",
            ]),
          },
        ],
      ]),
    });
    expect(checkFieldMap(p, codePicks(p, withAnswer), withAnswer).fields).toEqual([]);
  });

  it("ticks exactly the boxes Paul chose, while the list is the same (NS-498)", () => {
    const label = "Languages (check all that apply)";
    const options = ["English", "French", "German"];
    const p = page(field({ locator: "langs", kind: "checkbox_group", label, options }));
    const answered = (text: string, saw = options) =>
      ctx({
        fieldAnswers: new Map([
          [
            "langs",
            { question: label, text, canonicalId: genericSelectionId("langs", label, saw) },
          ],
        ]),
      });
    const mapped = (c: MapContext) => checkFieldMap(p, codePicks(p, c), c);
    expect(mapped(answered("English\nGerman")).fields).toEqual([
      {
        locator: "langs",
        key: { source: "this_application" },
        optionIndex: null,
        optionIndexes: [0, 2],
        value: "English\nGerman",
      },
    ]);
    for (const c of [answered("English\nSpanish"), answered("English", ["English", "French"])])
      expect(mapped(c).unmapped).toMatchObject([{ locator: "langs", reason: "no_option" }]);
  });

  it("fills contact fields only when the whole label names them", () => {
    const p = page(
      field({ locator: "fn", label: "First name *" }),
      field({ locator: "ln", label: "Last Name" }),
      field({ locator: "em", label: "Email address:" }),
      field({ locator: "ph", label: "Phone number" }),
      field({ locator: "ref", label: "Referrer's email", required: false }),
    );
    const checked = checkFieldMap(p, codePicks(p, ctx()), ctx());
    expect(checked.fields.map((f) => [f.locator, f.value])).toEqual([
      ["fn", "Test"],
      ["ln", "Person"],
      ["em", "test@example.com"],
      ["ph", "+1 555 0100"],
    ]);
    expect(checked.unmapped).toEqual([{ locator: "ref", required: false, reason: "no_pick" }]);
  });

  it("uploads the resume only to a field labelled as the resume", () => {
    const p = page(
      field({ locator: "cv", kind: "file", label: "Resume/CV" }),
      field({ locator: "other", kind: "file", label: "Portfolio", required: false }),
    );
    const checked = checkFieldMap(p, codePicks(p, ctx()), ctx());
    expect(checked.fields).toEqual([
      {
        locator: "cv",
        key: { source: "file", file: "resume" },
        optionIndex: null,
        value: RESUME.fileName,
      },
    ]);
  });

  it("picks the one option equal to a setting's answer, by its index", () => {
    const p = page(
      field({
        locator: "auth",
        kind: "select",
        label: AUTH_LABEL,
        options: ["Select…", "No, I am not authorized", "Yes"],
      }),
    );
    const checked = checkFieldMap(p, codePicks(p, ctx()), ctx());
    expect(checked.fields).toEqual([
      {
        locator: "auth",
        key: { source: "setting", field: "work_authorization", qualifier: "United States" },
        optionIndex: 2,
        value: "Yes",
      },
    ]);
  });

  it("never picks an option that only contains the answer", () => {
    // Paul's choice on #836 (ADR-0047): "Yes, I am authorized" now starts with the answer, so
    // this case uses an option that only contains it.
    const p = page(
      field({
        locator: "auth",
        kind: "radio_group",
        label: AUTH_LABEL,
        options: ["I said yes, I am authorized", "No"],
      }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped).toEqual([
      { locator: "auth", required: true, reason: "no_option" },
    ]);
  });

  it("picks the one option that starts with a Yes setting's answer, by its index (ADR-0047)", () => {
    const p = page(
      field({
        locator: "auth",
        kind: "radio_group",
        label: AUTH_LABEL,
        options: ["Yes, I am authorized", "No"],
      }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).fields).toEqual([
      {
        locator: "auth",
        key: { source: "setting", field: "work_authorization", qualifier: "United States" },
        optionIndex: 0,
        value: "Yes, I am authorized",
      },
    ]);
  });

  it("never picks an option whose clause after Yes qualifies it (ADR-0047)", () => {
    const p = page(
      field({
        locator: "auth",
        kind: "radio_group",
        label: AUTH_LABEL,
        options: ["Yes, but I will require sponsorship", "No"],
      }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped).toEqual([
      { locator: "auth", required: true, reason: "no_option" },
    ]);
  });

  it("never fills a banked answer into a choice, even one that starts with Yes (ADR-0047)", () => {
    const bank = new Map([["why-this-company", bankEntry("Yes")]]);
    const c = ctx({ bank });
    const p = page(
      field({
        locator: "why",
        kind: "radio_group",
        label: "Why do you want to work at Example Co?",
        options: ["Yes, very much", "No"],
      }),
    );
    const picks = [
      { locator: "why", key: { source: "answer", code: "why-this-company" } as const },
    ];
    expect(checkFieldMap(p, picks, c).unmapped.map((u) => u.reason)).toEqual(["kind_mismatch"]);
  });

  it("stops when two options equal the answer", () => {
    const p = page(
      field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Yes", "yes "] }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped[0]?.reason).toBe("no_option");
  });

  it("fills a narrative question from the bank with the company named", () => {
    const bank = new Map([["why-this-company", bankEntry("I like how {company} ships.")]]);
    const p = page(
      field({
        locator: "why",
        kind: "textarea",
        label: "Why do you want to work at Example Corp?",
      }),
    );
    const checked = checkFieldMap(p, codePicks(p, ctx({ bank })), ctx({ bank }));
    expect(checked.fields).toEqual([
      {
        locator: "why",
        key: { source: "answer", code: "why-this-company" },
        optionIndex: null,
        value: "I like how Example Corp ships.",
      },
    ]);
  });

  it("never cuts a banked answer that is too long for its field", () => {
    const bank = new Map([["why-this-company", bankEntry("I like how {company} ships.")]]);
    const p = page(
      field({ locator: "why", kind: "textarea", label: "Why Example Corp?", maxLength: 10 }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx({ bank })), ctx({ bank })).unmapped).toEqual([
      { locator: "why", required: true, reason: "too_long" },
    ]);
  });
});

describe("labels that match a question but ask something else", () => {
  const settings = [
    { field: "work_authorization", qualifier: "United States", value: "yes" },
    { field: "needs_sponsorship", qualifier: "", value: "no" },
  ];

  it("leaves a work authorization question about another country unanswered", () => {
    const p = page(
      field({
        locator: "q",
        label: "Are you authorized to work in a country other than the United States?",
      }),
    );
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).fields).toEqual([]);
  });

  it("leaves a sponsorship question about someone else unanswered", () => {
    const p = page(field({ locator: "q", label: "Will your spouse require visa sponsorship?" }));
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).fields).toEqual([]);
  });

  it("still answers the plain sponsorship question", () => {
    const p = page(field({ locator: "q", label: "Do you need sponsorship?" }));
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).fields.map((f) => f.value)).toEqual(["No"]);
  });

  it("never pastes a banked answer into a label with an extra ask", () => {
    const bank = new Map([["why-this-company", bankEntry("I like how {company} ships.")]]);
    const p = page(
      field({
        locator: "why",
        kind: "textarea",
        label: "Why do you want to work at Example Corp? Also list your current salary.",
      }),
    );
    const c = ctx({ bank });
    expect(checkFieldMap(p, codePicks(p, c), c).fields).toEqual([]);
  });

  it("never picks a full-width option the Gate would read as another value", () => {
    const p = page(
      field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Ｙｅｓ", "No"] }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped[0]?.reason).toBe("no_option");
  });
});

describe("checkFieldMap against picks it didn't make", () => {
  it("refuses a negated label whatever key it is given", () => {
    const p = page(
      field({
        locator: "auth",
        label: "Are you not legally authorized to work in the United States?",
      }),
    );
    const picks = [
      {
        locator: "auth",
        key: {
          source: "setting",
          field: "work_authorization",
          qualifier: "United States",
        } as const,
      },
    ];
    expect(checkFieldMap(p, picks, ctx()).unmapped).toEqual([
      { locator: "auth", required: true, reason: "label_refused" },
    ]);
  });

  it("refuses Paul's email for a field that asks for someone else's", () => {
    const p = page(field({ locator: "ref", label: "Referrer's email" }));
    const picks = [{ locator: "ref", key: { source: "contact", field: "email" } as const }];
    expect(checkFieldMap(p, picks, ctx()).unmapped[0]?.reason).toBe("not_matched");
  });

  it("refuses a setting the label doesn't ask about", () => {
    const settings = [
      { field: "work_authorization", qualifier: "United States", value: "yes" },
      { field: "work_authorization", qualifier: "Canada", value: "no" },
    ];
    const p = page(field({ locator: "auth", label: AUTH_LABEL }));
    const picks = [
      {
        locator: "auth",
        key: { source: "setting", field: "work_authorization", qualifier: "Canada" } as const,
      },
    ];
    expect(checkFieldMap(p, picks, ctx({ settings })).unmapped[0]?.reason).toBe("not_matched");
  });

  it("refuses a banked answer for a label code matches to another question", () => {
    const bank = new Map([["why-this-company", bankEntry("I like how {company} ships.")]]);
    const p = page(field({ locator: "q", kind: "textarea", label: "Tell us about a hard bug." }));
    const picks = [{ locator: "q", key: { source: "answer", code: "why-this-company" } as const }];
    expect(checkFieldMap(p, picks, ctx({ bank })).unmapped[0]?.reason).toBe("not_matched");
  });

  it("ignores a pick for a locator the page doesn't have", () => {
    const p = page(field({ locator: "fn", label: "First name" }));
    const picks = [
      { locator: "fn", key: { source: "contact", field: "firstName" } as const },
      { locator: "elsewhere", key: { source: "contact", field: "email" } as const },
    ];
    expect(checkFieldMap(p, picks, ctx()).fields.map((f) => f.locator)).toEqual(["fn"]);
  });
});

describe("checkFieldMap's own guards", () => {
  it("refuses a label with lookalike letters whatever key it is given", () => {
    // "Stаtes" with a Cyrillic а: a disguised label, not a negated one.
    const p = page(
      field({
        locator: "q",
        label: "Are you legally authorized to work in the United St\u0430tes?",
      }),
    );
    const picks = [
      {
        locator: "q",
        key: {
          source: "setting",
          field: "work_authorization",
          qualifier: "United States",
        } as const,
      },
    ];
    expect(checkFieldMap(p, picks, ctx()).unmapped).toEqual([
      { locator: "q", required: true, reason: "label_refused" },
    ]);
  });

  it("uses hybrid for local in-person attendance only on plain Yes/No choices", () => {
    const office = "Are you able to work in-person out of our NYC SoHo office?";
    const map = (
      label: string,
      arrangement = "hybrid",
      city = "Brooklyn, NY, USA",
      options = ["No", "Yes"],
    ) => {
      const c = ctx({
        settings: [
          { field: "work_arrangement", value: arrangement, qualifier: "" },
          { field: "current_location", value: city, qualifier: "" },
        ],
      });
      const p = page(field({ locator: "q", label, kind: "radio_group", options }));
      return checkFieldMap(p, codePicks(p, c), c).fields;
    };
    expect(map(office)).toEqual([
      {
        locator: "q",
        key: { source: "setting", field: "work_arrangement", qualifier: null },
        value: "Yes",
        optionIndex: 1,
      },
    ]);
    expect(map("Can you work in person?")).toHaveLength(1);
    expect(map("Can you work onsite at our Denver office?", "onsite", "Denver, CO")).toHaveLength(
      1,
    );
    expect(map(office, "remote")).toEqual([]);
    expect(map(office, "hybrid", "Albany, New York")).toEqual([]);
    expect(map(office, "hybrid", "NYC", ["Yes, every day", "No"])).toEqual([]);
    for (const question of [
      "Can you work in person five days a week?",
      "Can you work in-person starting immediately?",
      "Can you work onsite full time?",
      "Can you work in person in our London office?",
      "Can you not work in person?",
    ])
      expect(map(question)).toEqual([]);
  });

  it("leaves out a setting whose answer the Gate would read as another value", () => {
    // Stored "onsite", answered "On-site": the Gate compares case and spacing aside only.
    const settings = [{ field: "work_arrangement", qualifier: "", value: "onsite" }];
    const p = page(field({ locator: "q", label: "Do you prefer remote, hybrid or on-site work?" }));
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).unmapped).toEqual([
      { locator: "q", required: true, reason: "no_value" },
    ]);
  });

  it("never cuts a contact detail longer than its field", () => {
    const p = page(field({ locator: "fn", label: "First name", maxLength: 2 }));
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped).toEqual([
      { locator: "fn", required: true, reason: "too_long" },
    ]);
  });

  it("puts a contact detail only in a text field and the resume only in a file field", () => {
    const p = page(
      field({ locator: "em", kind: "select", label: "Email", options: ["test@example.com"] }),
      field({ locator: "cv", label: "Resume" }),
    );
    const picks = [
      { locator: "em", key: { source: "contact", field: "email" } as const },
      { locator: "cv", key: { source: "file", file: "resume" } as const },
    ];
    expect(checkFieldMap(p, picks, ctx()).unmapped.map((u) => u.reason)).toEqual([
      "kind_mismatch",
      "kind_mismatch",
    ]);
  });
});

describe("buildGenericPackage", () => {
  it("counts each required field it can't fill under its needs-you code", () => {
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "ph", label: "Phone" }),
      field({ locator: "cl", kind: "file", label: "Cover letter" }),
      field({ locator: "pf", kind: "file", label: "Portfolio" }),
      field({ locator: "q1", label: "Favourite colour?" }),
      field({ locator: "q2", label: "Pronouns" }),
      field({ locator: "clt", kind: "textarea", label: "Cover letter" }),
      field({ locator: "opt", label: "Anything else?", required: false }),
    );
    const built = build(p, { contact: { ...CONTACT, phone: null } });
    expect(built).toEqual({
      ok: false,
      error: {
        kind: "NeedsHuman",
        reasons: { no_phone: 1, cover_letter: 2, file_upload: 1, unmapped_required: 2 },
      },
    });
  });

  it("leaves an optional field it can't fill blank and builds the same package twice", () => {
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({ locator: "opt", label: "Anything else?", required: false }),
    );
    const first = build(p);
    const second = build(p);
    if (!first.ok || !second.ok) throw new Error("not built");
    expect([
      first.value.package.firstPage.fields.map((f) => f.locator),
      first.value.package.laterPageValues,
      first.value.sha256,
    ]).toEqual([["fn", "cv"], [], second.value.sha256]);
  });

  it("reads a form with only an email box as no application, never filing Paul's address", () => {
    const p = page(field({ locator: "email", label: "Email address" }));
    expect(build(p)).toEqual({
      ok: false,
      error: { kind: "NeedsHuman", reasons: { not_a_form: 1 } },
    });
  });

  it("builds a form with no resume field when it takes Paul's first name, last name and email", () => {
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "ln", label: "Last name" }),
      field({ locator: "em", label: "Email" }),
    );
    const built = build(p);
    expect(built.ok && built.value.package.firstPage.fields.map((f) => f.locator)).toEqual([
      "fn",
      "ln",
      "em",
    ]);
  });
});

describe("a cover letter upload (NS-390)", () => {
  const LETTER = { fileName: "Test-Person-cover-letter.pdf", sha256: "b".repeat(64) };
  const formWith = (letter: Partial<GenericField>) =>
    page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({ locator: "cl", kind: "file", label: "Cover letter", ...letter }),
    );

  it("puts the stored letter into a required cover letter upload, and names it on the package", () => {
    const built = build(formWith({}), { coverLetter: LETTER });
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    const letterField = built.value.package.firstPage.fields.find((f) => f.locator === "cl");
    expect([letterField?.key, letterField?.value, built.value.package.coverLetter]).toEqual([
      { source: "file", file: "cover_letter" },
      LETTER.fileName,
      LETTER,
    ]);
  });

  it("still stops for Paul when there is no letter to send", () => {
    expect(build(formWith({}), { coverLetter: null })).toEqual({
      ok: false,
      error: { kind: "NeedsHuman", reasons: { cover_letter: 1 } },
    });
  });

  it("leaves an optional cover letter upload empty and names no letter", () => {
    const built = build(formWith({ required: false }), { coverLetter: LETTER });
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    expect([
      built.value.package.firstPage.fields.map((f) => f.locator),
      Object.hasOwn(built.value.package, "coverLetter"),
    ]).toEqual([["fn", "cv"], false]);
  });

  it("never sends the letter to a box that also names the resume", () => {
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "ln", label: "Last name" }),
      field({ locator: "em", label: "Email" }),
      field({ locator: "both", kind: "file", label: "Resume or cover letter" }),
    );
    expect(build(p, { coverLetter: LETTER })).toEqual({
      ok: false,
      error: { kind: "NeedsHuman", reasons: { cover_letter: 1 } },
    });
  });

  it("refuses a pick of the letter for a file box that isn't a cover letter's", () => {
    const p = page(field({ locator: "pf", kind: "file", label: "Portfolio" }));
    const checked = checkFieldMap(
      p,
      [{ locator: "pf", key: { source: "file", file: "cover_letter" } }],
      ctx({ coverLetter: LETTER }),
    );
    expect(checked).toEqual({
      fields: [],
      unmapped: [{ locator: "pf", required: true, reason: "not_matched" }],
    });
  });
});

describe("a built package at the Gate", () => {
  // The database and its records are set up in the hooks, under the config's 30 s hook limit (a
  // busy CI runner took 12 s to open PGlite and seed it inside the test's own 5 s).
  let db: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;
  let seeded: { applicationId: string; jobId: string };
  let pdf = "";
  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    const app = await seedApplication(db, "queued");
    seeded = app;
    candidateId = CandidateId.parse(app.candidateId);
    await setGateClock(db, new Date("2026-12-02T12:00:00Z"));
    pdf = await storeInputs(db, candidateId, app.jobId, app.applicationId);
  });
  afterEach(() => close());

  it("files through requestGenericPackageApproval, waiting for Paul with every value new", async () => {
    const inputs = await readPackageInputs(db, candidateId, seeded.applicationId);
    const bankRow = inputs?.bank[0];
    if (!inputs || !bankRow) throw new Error("no inputs");
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "ln", label: "Last name" }),
      field({ locator: "em", label: "Email" }),
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Yes", "No"] }),
      field({ locator: "why", kind: "textarea", label: "Why our company?" }),
    );
    const built = buildGenericPackage({
      packageId: randomUUID(),
      applicationId: seeded.applicationId,
      applyUrl: "https://careers.example.com/jobs/42/apply",
      page: p,
      contact: { ...CONTACT, phone: null },
      resume: { fileName: RESUME.fileName, sha256: pdf },
      settings: inputs.settings,
      bank: new Map([[bankRow.canonicalId, { ...bankRow, answerId: bankRow.answerId }]]),
      company: inputs.companyName,
    });
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    const filed = await requestGenericPackageApproval(db, {
      candidateId,
      package: built.value.package,
      actor: "system",
      idempotencyKey: `package:${built.value.package.packageId}`,
    });
    expect(filed.ok && filed.value.decision).toBe(null);
    const rows = await db.select().from(approvalSchema.approvalRequest);
    const row = rows.find((r) => r.kind === "application_package");
    expect(row?.facts).toEqual({
      fit: null,
      adapter: "generic",
      formSeenBefore: false,
      answers: [
        { source: "new", freeTextWords: 1 },
        { source: "new", freeTextWords: 1 },
        { source: "new", freeTextWords: 1 },
        { source: "new", freeTextWords: 0 },
        { source: "new", freeTextWords: 0 },
        { source: "new", freeTextWords: 6 },
      ],
      // No score stored, so no queue band: not sent unseen (ADR-0050).
      profileOnly: false,
      // A company's own career site: never one the built-in rule sends on (NS-552).
      site: null,
    });
  });

  it("checks a postal address against storage and the exact field label at approval", async () => {
    const address = {
      country: "United States",
      addressLine1: "1 Example Street",
      addressLine2: null,
      city: "Example City",
      region: "NY",
      postalCode: "10001",
      county: null,
    };
    await setAddress(db, { candidateId, address });
    const p = page(
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({ locator: "street", label: "Street address *" }),
      field({ locator: "other", label: "Referrer's street address", required: false }),
      field({ locator: "middle", label: "Middle name", required: false }),
    );
    const built = build(p, {
      packageId: randomUUID(),
      applicationId: seeded.applicationId,
      contact: { ...CONTACT, phone: null },
      resume: { ...RESUME, sha256: pdf },
      address,
    });
    if (!built.ok) throw new Error("address package could not be built");
    expect(built.value.package.firstPage.fields.map((f) => [f.locator, f.key.source])).toEqual([
      ["cv", "file"],
      ["street", "address"],
    ]);
    const request = (fields: typeof built.value.package.firstPage.fields) =>
      requestGenericPackageApproval(db, {
        candidateId,
        package: { ...built.value.package, firstPage: { page: p, fields } },
        actor: "system",
        idempotencyKey: randomUUID(),
      });
    const fields = built.value.package.firstPage.fields;
    const altered = await request(
      fields.map((f) => (f.locator === "street" ? { ...f, value: "2 Example Street" } : f)),
    );
    expect(altered).toMatchObject({ ok: false, error: { kind: "InvalidRequest" } });
    const filed = await request(fields);
    expect(filed.ok && filed.value.decision).toBe(null);
  });

  it("prepares a form with country and state dropdowns, rechecking each choice at approval", async () => {
    const address = {
      country: "United States",
      region: "NY",
      city: "Example City",
      postalCode: "10001",
      county: null,
      addressLine1: "1 Example Street",
      addressLine2: null,
    };
    await setAddress(db, { candidateId, address });
    const p = page(
      field({ locator: "given", label: "Given Name(s) *" }),
      field({ locator: "family", label: "Last Name (Surname)" }),
      field({ locator: "email", label: "Please enter your primary e-mail address" }),
      field({ locator: "resume", kind: "file", label: "Upload your résumé" }),
      field({ locator: "state", label: "State / Province", kind: "select", options: ["NJ", "NY"] }),
      field({
        locator: "country",
        label: "Country / Region",
        kind: "select",
        options: [...Array.from({ length: 248 }, (_, i) => `Country ${i}`), "UNITED STATES"],
      }),
      field({ locator: "postal", label: "ZIP / Postal Code" }),
    );
    const saved = await saveJobForm(db, {
      candidateId,
      jobId: seeded.jobId,
      ats: GENERIC_FORM_ATS,
      questions: pageQuestions(p),
    });
    expect(saved.status).toBe("stored");
    const stored = await readJobForm(db, candidateId, seeded.jobId);
    expect(stored && storedPage(stored.questions)).toEqual({ fields: p.fields });
    const built = build(p, {
      packageId: randomUUID(),
      applicationId: seeded.applicationId,
      contact: { ...CONTACT, phone: null },
      resume: { ...RESUME, sha256: pdf },
      address,
    });
    if (!built.ok) throw new Error("could not prepare application");
    const pkg = built.value.package;
    const { fields } = pkg.firstPage;
    expect(fields.map((f) => [f.locator, f.value, f.optionIndex])).toEqual([
      ["given", CONTACT.firstName, null],
      ["family", CONTACT.lastName, null],
      ["email", CONTACT.email, null],
      ["resume", RESUME.fileName, null],
      ["state", "NY", 1],
      ["country", "UNITED STATES", 248],
      ["postal", "10001", null],
    ]);
    const request = (firstPage: typeof pkg.firstPage) =>
      requestGenericPackageApproval(db, {
        candidateId,
        package: { ...pkg, firstPage },
        actor: "system",
        idempotencyKey: randomUUID(),
      });
    const forged = fields.map((f) =>
      f.locator === "state" ? { ...f, optionIndex: 0, value: "NJ" } : f,
    );
    expect(await request({ page: p, fields: forged })).toMatchObject({
      ok: false,
      error: { kind: "InvalidRequest" },
    });
    const duplicate = {
      ...p,
      fields: p.fields.map((f) => (f.locator === "state" ? { ...f, options: ["ny", "NY"] } : f)),
    };
    expect(await request({ page: duplicate, fields })).toMatchObject({
      ok: false,
      error: { kind: "InvalidRequest" },
    });
    const ambiguous = build(duplicate, { address });
    expect(ambiguous).toMatchObject({
      ok: false,
      error: { kind: "NeedsHuman", reasons: { unmapped_required: 1 } },
    });
    expect(await request(pkg.firstPage)).toMatchObject({ ok: true, value: { decision: null } });
  });

  it("files a generic package after the user approves a required choice inline", async () => {
    const p = page(
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({
        locator: "onsite",
        kind: "radio_group",
        label: "Can you work in person five days a week?",
        options: ["Yes", "No"],
      }),
    );
    const [q] = genericDraftable(p, ctx(), true);
    if (!q) throw new Error("missing question");
    expect(
      await reviewApplicationAnswer(db, {
        candidateId,
        applicationId: seeded.applicationId,
        fieldName: q.fieldName,
        canonicalId: q.canonicalId,
        kind: "this_application",
        question: q.question,
        confidence: q.confidence,
        text: "Yes",
      }),
    ).toBe(true);
    await setGateClock(
      db,
      new Date(Date.parse("2026-12-02T12:00:00Z") + 2 * UNDO_WINDOW_MS + 120_000),
    );
    const inputs = await readPackageInputs(db, candidateId, seeded.applicationId);
    const built = build(p, {
      packageId: randomUUID(),
      applicationId: seeded.applicationId,
      contact: { ...CONTACT, phone: null },
      resume: { ...RESUME, sha256: pdf },
      fieldAnswers: new Map(inputs?.fieldAnswers.map((a) => [a.fieldName, a])),
    });
    if (!built.ok) throw new Error("approved choice package could not be built");
    const request = (value: typeof built.value.package) =>
      requestGenericPackageApproval(db, {
        candidateId,
        package: value,
        actor: "system",
        idempotencyKey: randomUUID(),
      });
    const altered = await request({
      ...built.value.package,
      firstPage: {
        page: p,
        fields: built.value.package.firstPage.fields.map((f) =>
          f.locator === "onsite" ? { ...f, optionIndex: 1, value: "No" } : f,
        ),
      },
    });
    expect(altered).toMatchObject({ ok: false, error: { kind: "InvalidRequest" } });
    const filed = await request(built.value.package);
    expect(filed.ok && filed.value.decision).toBe(null);
  });
  it("files a freshly confirmed choice immediately from storage while final approval is still pending", async () => {
    const p = page(
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({
        locator: "onsite",
        kind: "radio_group",
        label: "Can you work in person five days a week?",
        options: ["Yes", "No"],
      }),
    );
    const [q] = genericDraftable(p, ctx(), true);
    if (!q) throw new Error("missing question");
    const saved = await saveApplicationAnswer(db, {
      candidateId,
      applicationId: seeded.applicationId,
      fieldName: q.fieldName,
      canonicalId: q.canonicalId,
      draftCanonicalId: q.canonicalId,
      question: q.question,
      text: "Yes",
    });
    expect(saved).not.toBeNull();
    const inputs = await readPackageInputs(db, candidateId, seeded.applicationId);
    const built = build(p, {
      packageId: randomUUID(),
      applicationId: seeded.applicationId,
      contact: { ...CONTACT, phone: null },
      resume: { ...RESUME, sha256: pdf },
      fieldAnswers: new Map(inputs?.fieldAnswers.map((a) => [a.fieldName, a])),
    });
    if (!built.ok) throw new Error("approved choice package could not be built");
    const request = (value: typeof built.value.package) =>
      requestGenericPackageApproval(db, {
        candidateId,
        package: value,
        actor: "system",
        idempotencyKey: randomUUID(),
      });
    const altered = await request({
      ...built.value.package,
      firstPage: {
        page: p,
        fields: built.value.package.firstPage.fields.map((f) =>
          f.locator === "onsite" ? { ...f, optionIndex: 1, value: "No" } : f,
        ),
      },
    });
    expect(altered).toMatchObject({ ok: false, error: { kind: "InvalidRequest" } });
    const filed = await request(built.value.package);
    expect(filed.ok && filed.value.decision).toBe(null);
  });
  it("files a cover letter only when it is Paul's current one (NS-390)", async () => {
    const inputs = await readPackageInputs(db, candidateId, seeded.applicationId);
    if (!inputs) throw new Error("no inputs");
    const letter = await setCoverLetter(db, {
      candidateId,
      bytes: new TextEncoder().encode("%PDF-1.7 synthetic letter"),
    });
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "cv", kind: "file", label: "Resume" }),
      field({ locator: "cl", kind: "file", label: "Cover letter" }),
    );
    const fileWith = async (sha256: string) => {
      const built = buildGenericPackage({
        packageId: randomUUID(),
        applicationId: seeded.applicationId,
        applyUrl: "https://careers.example.com/jobs/42/apply",
        page: p,
        contact: { ...CONTACT, phone: null },
        resume: { fileName: RESUME.fileName, sha256: pdf },
        coverLetter: { fileName: "Test-Person-cover-letter.pdf", sha256 },
        settings: inputs.settings,
        bank: new Map(),
        company: inputs.companyName,
      });
      if (!built.ok) throw new Error(JSON.stringify(built.error));
      return requestGenericPackageApproval(db, {
        candidateId,
        package: built.value.package,
        actor: "system",
        idempotencyKey: `package:${built.value.package.packageId}`,
      });
    };
    const other = await fileWith("d".repeat(64));
    // The Gate reads each file box's label itself: a package that puts the letter, or the resume,
    // into a "Portfolio" box is refused by its place, whoever built it.
    const relabelled = async (locator: string) => {
      const built = buildGenericPackage({
        packageId: randomUUID(),
        applicationId: seeded.applicationId,
        applyUrl: "https://careers.example.com/jobs/42/apply",
        page: p,
        contact: { ...CONTACT, phone: null },
        resume: { fileName: RESUME.fileName, sha256: pdf },
        coverLetter: { fileName: "Test-Person-cover-letter.pdf", sha256: letter.sha256 },
        settings: inputs.settings,
        bank: new Map(),
        company: inputs.companyName,
      });
      if (!built.ok) throw new Error(JSON.stringify(built.error));
      const pkg = built.value.package;
      const page = {
        ...pkg.firstPage.page,
        fields: pkg.firstPage.page.fields.map((f) =>
          f.locator === locator ? { ...f, label: "Portfolio" } : f,
        ),
      };
      return requestGenericPackageApproval(db, {
        candidateId,
        package: { ...pkg, firstPage: { ...pkg.firstPage, page } },
        actor: "system",
        idempotencyKey: `package:${pkg.packageId}`,
      });
    };
    expect([await relabelled("cl"), await relabelled("cv")]).toEqual([
      { ok: false, error: { kind: "InvalidRequest", fields: ["package.firstPage.fields.2"] } },
      { ok: false, error: { kind: "InvalidRequest", fields: ["package.firstPage.fields.1"] } },
    ]);
    const own = await fileWith(letter.sha256);
    expect([other, own.ok]).toEqual([
      { ok: false, error: { kind: "InvalidRequest", fields: ["package.coverLetter"] } },
      true,
    ]);
    if (!own.ok) throw new Error("not filed");
    // To approve sees it: the card says it sends Paul's current letter, serves the file, and
    // names the field's fill by name only.
    const requestId = own.value.requestId;
    const served = await readPackageCoverLetter(db, candidateId, requestId);
    const view = await readGenericPackageView(db, candidateId, requestId);
    expect([
      await packagesWithCoverLetter(db, candidateId, [requestId]),
      served?.kind === "letter" && new TextDecoder().decode(served.pdf ?? new Uint8Array()),
      view?.fields.map((f) => f.fill),
    ]).toEqual([
      [{ requestId, current: true, drafted: false }],
      "%PDF-1.7 synthetic letter",
      [{ from: "contact", field: "firstName" }, { from: "resume" }, { from: "cover_letter" }],
    ]);
    // Paul removes his letter while it waits: the card says the letter is no longer current, so
    // To approve refuses to send it (`letter_changed`).
    await removeCoverLetter(db, { candidateId });
    expect(await packagesWithCoverLetter(db, candidateId, [requestId])).toEqual([
      { requestId, current: false, drafted: false },
    ]);
  });
});

// The job's own career site, Paul's contact, a setting, a banked answer and a tailored PDF.
async function storeInputs(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
  applicationId: string,
): Promise<string> {
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId,
    url: "https://careers.example.com/jobs/42",
    method: "jsonld",
    ats: null,
    atsPostingId: null,
  });
  await setContact(db, { candidateId, contact: { ...CONTACT, phone: null } });
  await setProfileSetting(db, {
    candidateId,
    field: "work_authorization",
    qualifier: "United States",
    value: "yes",
  });
  await bankAnswer(db, candidateId, applicationId, "I like how {company} ships.");
  await writeProfileImport(db, {
    candidateId,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
  });
  const [source] = await db
    .select({ id: profileSchema.profileSource.id })
    .from(profileSchema.profileSource);
  await saveTailoredResume(db, {
    candidateId,
    jobId,
    profileSourceId: source?.id ?? "",
    resume: {},
    validation: { ok: true },
    score: {},
    droppedSkills: [],
    summary: {
      lines: 0,
      atoms: 0,
      addedSkills: 0,
      droppedSkills: 0,
      notClaimed: 0,
      keywordsCovered: 0,
      keywordsTotal: 0,
      titleMatch: "none",
      atsPass: true,
      valid: true,
      failures: 0,
    },
    pdf: new TextEncoder().encode("%PDF-1.7 synthetic"),
  });
  const inputs = await readPackageInputs(db, candidateId, applicationId);
  return inputs?.resume?.pdfSha256 ?? "";
}

async function bankAnswer(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
  shortText: string,
): Promise<void> {
  const answerId = randomUUID();
  const content = { canonicalId: "why-this-company", shortText, longText: null };
  const requested = await requestApproval(db, {
    candidateId,
    kind: "answer",
    subject: `answer:${answerId}`,
    contentSha256: answerContentSha256({ ...content, kind: "company_specific", applicationId }),
    facts: null,
    actor: "agent:answers",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const result = decided.ok ? decided.value[0]?.result : undefined;
  if (!result?.ok) throw new Error("not approved");
  await setGateClock(db, new Date(Date.parse("2026-12-02T12:00:00Z") + UNDO_WINDOW_MS + 60_000));
  const saved = await saveApprovedAnswer(db, {
    candidateId,
    answerId,
    decisionId: result.value.decisionId,
    applicationId,
    kind: "company_specific",
    edited: false,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
    traceId: null,
    ...content,
  });
  if (!saved.ok) throw new Error(saved.error.kind);
}

describe("a lookup box (NS-401)", () => {
  const PLACE = "Springfield, Ohio, United States";
  const settings = [{ field: "current_location", qualifier: "", value: PLACE }];
  const box = (label: string) =>
    page(field({ locator: "path:_systemfield_location", kind: "combobox", label }));

  it("puts the Bronx's city-level option in the review package only for Ashby's picker", () => {
    const c = ctx({ settings: [{ field: "current_location", qualifier: "", value: "Bronx, NY" }] });
    const p = box("Location");
    const ashby = { ...p, actionHost: "jobs.ashbyhq.com" };
    expect(checkFieldMap(ashby, codePicks(ashby, c), c).fields[0]?.value).toBe(
      "New York City, New York, United States",
    );
    expect(checkFieldMap(p, codePicks(p, c), c).fields[0]?.value).toBe("Bronx, NY");
  });

  it("takes the stored location as text, with no option to pick", () => {
    const p = box("Location");
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).fields).toEqual([
      {
        locator: "path:_systemfield_location",
        key: { source: "setting", field: "current_location", qualifier: null },
        optionIndex: null,
        value: PLACE,
      },
    ]);
  });

  it("takes nothing for a label asking where Paul would like to work", () => {
    const p = box("Preferred location");
    const c = ctx({ settings });
    expect(checkFieldMap(p, codePicks(p, c), c).unmapped).toEqual([
      { locator: "path:_systemfield_location", required: true, reason: "no_pick" },
    ]);
  });

  it("refuses any other key, such as a contact detail", () => {
    const p = box("Location");
    const picks = [
      {
        locator: "path:_systemfield_location",
        key: { source: "contact", field: "email" } as const,
      },
    ];
    expect(checkFieldMap(p, picks, ctx({ settings })).unmapped[0]?.reason).toBe("kind_mismatch");
  });

  it("refuses another setting, even one its label asks for", () => {
    // A lookup box whose label is a work-authorization question still takes only the location.
    const p = box(AUTH_LABEL);
    const picks = [
      {
        locator: "path:_systemfield_location",
        key: {
          source: "setting",
          field: "work_authorization",
          qualifier: "United States",
        } as const,
      },
    ];
    const both = [
      ...settings,
      { field: "work_authorization", qualifier: "United States", value: "yes" },
    ];
    expect(checkFieldMap(p, picks, ctx({ settings: both })).unmapped).toEqual([
      { locator: "path:_systemfield_location", required: true, reason: "kind_mismatch" },
    ]);
  });

  it("takes nothing while no location is stored", () => {
    const p = box("Location");
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).fields).toEqual([]);
  });
});

describe("a name box (NS-401)", () => {
  it("takes Paul's full name for a box labelled just Name, or Full name", () => {
    const p = page(
      field({ locator: "n", label: "Name *" }),
      field({ locator: "f", label: "Full name" }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).fields).toEqual([
      {
        locator: "n",
        key: { source: "contact", field: "fullName" },
        optionIndex: null,
        value: "Test Person",
      },
      {
        locator: "f",
        key: { source: "contact", field: "fullName" },
        optionIndex: null,
        value: "Test Person",
      },
    ]);
  });

  it("takes nothing for a preferred name or another thing's name", () => {
    const p = page(
      field({ locator: "p", label: "Preferred name" }),
      field({ locator: "s", label: "*Ｐreferred name" }),
      field({ locator: "pf", label: "Preferred full name" }),
      field({ locator: "pfirst", label: "Preferred first name" }),
      field({ locator: "c", label: "Company name" }),
      field({ locator: "r", label: "Referrer's name" }),
    );
    expect(checkFieldMap(p, codePicks(p, ctx()), ctx()).unmapped.map((u) => u.reason)).toEqual([
      "no_pick",
      "no_pick",
      "no_pick",
      "no_pick",
      "no_pick",
      "no_pick",
    ]);
  });
});

describe("an answer to the field's own question (NS-374 item 10)", () => {
  const ASKED = "What would you change about our onboarding flow?";
  const box = field({ locator: "q1", kind: "textarea", label: ASKED, maxLength: 200 });
  const answers = (question: string, text: string) => ({
    fieldAnswers: new Map([["q1", { question, text, canonicalId: fieldAnswerId("q1", question) }]]),
  });

  it("fills the field with Paul's approved answer, its company slot filled", () => {
    const own = ctx(answers(ASKED, "I would make {company}'s first week calmer."));
    const checked = checkFieldMap(page(box), codePicks(page(box), own), own);
    expect(checked.fields).toEqual([
      {
        locator: "q1",
        key: { source: "this_application" },
        optionIndex: null,
        value: "I would make Example Corp's first week calmer.",
      },
    ]);
  });

  it("leaves the field empty once the question is reworded, and never cuts an answer", () => {
    const reworded = ctx(answers(`${ASKED} Be brief.`, "Calmer first weeks."));
    const long = ctx(answers(ASKED, "x".repeat(201)));
    const ownPick = [{ locator: "q1", key: { source: "this_application" } as const }];
    expect([
      checkFieldMap(page(box), codePicks(page(box), reworded), reworded).unmapped,
      checkFieldMap(page(box), ownPick, long).unmapped,
    ]).toEqual([
      [{ locator: "q1", required: true, reason: "no_pick" }],
      [{ locator: "q1", required: true, reason: "too_long" }],
    ]);
  });

  it("never reuses an approved text answer as a choice", () => {
    const choice = field({ locator: "q1", kind: "select", label: ASKED, options: ["A", "B"] });
    const own = ctx(answers(ASKED, "A"));
    expect(
      checkFieldMap(page(choice), [{ locator: "q1", key: { source: "this_application" } }], own)
        .unmapped,
    ).toEqual([{ locator: "q1", required: true, reason: "no_option" }]);
  });
});

describe("a generic page kept with the job (NS-374 item 10)", () => {
  it("reads back exactly the fields it stored", () => {
    const p = page(
      field({ locator: "fn", label: "First name" }),
      field({ locator: "team", kind: "radio_group", label: "Team", options: ["Red", "Blue"] }),
      field({ locator: "q", kind: "textarea", label: null, maxLength: 300 }),
    );
    expect(storedPage(pageQuestions(p))).toEqual({ fields: p.fields });
  });

  it("reads an ATS's own form as no page", () => {
    expect(
      storedPage([
        {
          fieldName: "first_name",
          label: "First Name",
          required: true,
          kind: "text",
          choices: null,
          group: 0,
        },
      ]),
    ).toBeNull();
  });
});

describe("an approved answer to a question code reads as another one (NS-374 item 10)", () => {
  // Matches a narrative question, but its extra ask keeps a banked answer out of it.
  const ASKED = "Describe a challenging project you worked on. Also list your salary.";
  const box = field({ locator: "q1", kind: "textarea", label: ASKED, maxLength: 300 });

  it("is offered for drafting in the employer's words, and then fills the field", () => {
    const before = genericDraftable(page(box), ctx());
    const own = ctx({
      fieldAnswers: new Map([
        ["q1", { question: ASKED, text: "A migration.", canonicalId: fieldAnswerId("q1", ASKED) }],
      ]),
    });
    expect([
      before.map((q) => [q.question, q.thisApplication]),
      checkFieldMap(page(box), codePicks(page(box), own), own).fields.map((f) => [f.key, f.value]),
    ]).toEqual([[[ASKED, true]], [[{ source: "this_application" }, "A migration."]]]);
  });
});

it("maps alternate contact labels without taking a referrer's number", () => {
  const p = page(
    field({ locator: "a", label: "Confirm e-mail address (required)" }),
    field({ locator: "b", label: "Cellphone number" }),
    field({ locator: "c", label: "Referrer cellphone number" }),
  );
  const mapped = checkFieldMap(p, codePicks(p, ctx()), ctx());
  expect(mapped.fields.map((f) => [f.locator, f.value])).toEqual([
    ["a", CONTACT.email],
    ["b", CONTACT.phone],
  ]);
  expect(mapped.unmapped.map((f) => f.locator)).toEqual(["c"]);
});

// NS-463: the saved answers a general filler job's required questions wait on, by key only.
describe("genericMissingSettings", () => {
  const yesNo = { kind: "radio_group" as const, options: ["Yes", "No"] };
  // A work-authorization question naming no country is no saved answer's: it stays on the job's
  // own question list for Paul, so it is named nothing here.
  it("names the setting each required question waits on, once, with why", () => {
    const p = page(
      field({ locator: "first", label: "First name" }),
      field({ locator: "last", label: "Last name" }),
      field({ locator: "email", label: "Email" }),
      field({ locator: "li", label: "LinkedIn Profile" }),
      field({ locator: "li2", label: "LinkedIn profile URL" }),
      field({
        locator: "auth",
        label: "Are you legally authorized to work in the location where this role is based?",
        ...yesNo,
      }),
    );
    expect(genericMissingSettings(p, ctx())).toEqual([
      { field: "linkedin_url", reason: "no_setting" },
    ]);
  });

  it("names the country a keyed answer lacks", () => {
    const p = page(
      field({ locator: "first", label: "First name" }),
      field({ locator: "last", label: "Last name" }),
      field({ locator: "email", label: "Email" }),
      field({
        locator: "auth",
        label: "Are you legally authorized to work in Canada?",
        ...yesNo,
      }),
    );
    expect(genericMissingSettings(p, ctx())).toEqual([
      { field: "work_authorization", reason: "no_qualifier" },
    ]);
  });

  it("names nothing for a question that isn't factual, one already answered, or an optional one", () => {
    const p = page(
      field({ locator: "first", label: "First name" }),
      field({ locator: "last", label: "Last name" }),
      field({ locator: "email", label: "Email" }),
      field({ locator: "company", label: "Current/Most Recent Company Name" }),
      field({ locator: "auth", label: AUTH_LABEL, ...yesNo }),
      field({ locator: "li", label: "LinkedIn Profile", required: false }),
    );
    expect(genericMissingSettings(p, ctx())).toEqual([]);
  });

  it("never asks about a negated question", () => {
    const p = page(
      field({ locator: "first", label: "First name" }),
      field({ locator: "last", label: "Last name" }),
      field({ locator: "email", label: "Email" }),
      field({ locator: "li", label: "Do you not have a LinkedIn profile URL?", ...yesNo }),
    );
    expect(genericMissingSettings(p, ctx())).toEqual([]);
  });
});

// NS-497: the school question answered from the profile, and questions with a "not" asked of Paul.
describe("the school question and questions with a not in them (NS-497)", () => {
  const SCHOOL =
    'Which university are you currently attending or did you last attend? Please select "Other (School Not Listed)" if your school is not listed.';
  const CONSENT =
    "We may use AI notetakers in interviews. Your decision to opt out will not impact your candidacy.";
  const schools = field({
    locator: "school",
    kind: "select",
    label: SCHOOL,
    options: ["University 1", "University 2", "Other (School Not Listed)"],
  });
  const consent = field({
    locator: "consent",
    kind: "radio_group",
    label: CONSENT,
    options: ["I consent", "I do not consent"],
  });
  const own = (text: string, options = consent.options) =>
    ctx({
      fieldAnswers: new Map([
        [
          "consent",
          {
            question: CONSENT,
            text,
            canonicalId: genericChoiceAnswerId("consent", CONSENT, options),
          },
        ],
      ]),
    });

  it("picks the profile's school in the list, or types it in a text box", () => {
    const box = field({ locator: "typed", label: "Most recent school attended" });
    const p = page(schools, box);
    const c = ctx({ school: "University 2" });
    const key = { source: "education", field: "school" };
    expect(checkFieldMap(p, codePicks(p, c), c)).toEqual({
      fields: [
        { locator: "school", key, optionIndex: 1, value: "University 2" },
        { locator: "typed", key, optionIndex: null, value: "University 2" },
      ],
      unmapped: [],
    });
  });

  it("asks Paul, and never picks Other, when his school isn't listed or isn't known", () => {
    const p = page(schools);
    for (const c of [ctx({ school: "Lakeview College" }), ctx()]) {
      expect(checkFieldMap(p, codePicks(p, c), c).fields).toEqual([]);
      expect(genericDraftable(p, c)).toEqual([]);
      expect(genericDraftable(p, c, true)).toMatchObject([
        { fieldName: "school", options: schools.options, thisApplication: true },
      ]);
    }
  });

  it("offers a question with a not to Paul alone, with every option", () => {
    const why = field({ locator: "why", kind: "textarea", label: "Why would you not join us?" });
    const p = page(consent, why);
    expect(genericDraftable(p, ctx())).toEqual([]);
    const offered = genericDraftable(p, ctx(), true);
    expect(offered.map((q) => [q.fieldName, q.options, q.thisApplication])).toEqual([
      ["consent", ["I consent", "I do not consent"], true],
      ["why", undefined, true],
    ]);
    expect(offered.every((q) => q.unavailableReason === undefined)).toBe(true);
  });

  it("fills Paul's own pick, the one with a not included, while the options are the same", () => {
    const p = page(consent);
    const c = own("I do not consent");
    expect(checkFieldMap(p, codePicks(p, c), c).fields).toMatchObject([
      { key: { source: "this_application" }, optionIndex: 1, value: "I do not consent" },
    ]);
    const changed = own("I do not consent", ["I consent", "I do not consent", "Ask me later"]);
    expect(checkFieldMap(p, codePicks(p, changed), changed).unmapped).toMatchObject([
      { locator: "consent", reason: "no_option" },
    ]);
  });

  it("offers a short list on a question with a not whole or not at all, and others without unusable choices", () => {
    // A Cyrillic о in the second "consent".
    const hidden = page({ ...consent, options: ["I consent", "I do not cоnsent"] });
    expect(genericDraftable(hidden, ctx(), true)).toMatchObject([
      { fieldName: "consent", unavailableReason: "no_pick" },
    ]);
    const language = { label: "Preferred language", options: ["English", "Español", "中文"] };
    expect(genericDraftable(page({ ...consent, ...language }), ctx(), true)[0]?.options).toEqual([
      "English",
      "Español",
    ]);
    const many = Array.from({ length: 4998 }, (_, i) => `University ${i}`);
    const long = page({ ...schools, options: [...many, "Lakeview College", "Lakeview college"] });
    expect(genericDraftable(long, ctx(), true)[0]?.options).toEqual(many);
  });

  it("keeps a disguised question blocked", () => {
    // A Cyrillic о in "consent".
    const p = page({ ...consent, label: "Do you cоnsent?" });
    expect(genericDraftable(p, ctx(), true)).toMatchObject([
      { fieldName: "consent", unavailableReason: "no_pick" },
    ]);
  });
});
