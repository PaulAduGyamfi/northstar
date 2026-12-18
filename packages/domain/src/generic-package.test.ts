import { describe, expect, it } from "vitest";
import {
  contactValue,
  fieldListSha256,
  type GenericApplicationPackage,
  type GenericField,
  type GenericFormPage,
  GenericFormPage as GenericFormPageSchema,
  genericHost,
  genericPackageSha256,
  genericRequisitionTarget,
  isApplicationShaped,
  LATER_PAGE_PLAIN_FIELDS,
  laterValueNeedsTick,
  type MappedField,
  mapProblems,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  oracleSettingAllowed,
  oracleShapeProblems,
  parseGenericPackage,
  sameFormAfterFill,
  takesOwnChoice,
  takesSeveralChoices,
  valueKeyId,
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
    {
      locator: "why",
      kind: "textarea",
      required: false,
      label: "Why this role?",
      options: [],
      maxLength: 500,
    },
    { locator: "cv", kind: "file", required: true, label: "Resume", options: [], maxLength: null },
  ],
};
const [firstName, authorized] = page.fields as [GenericField, GenericField];

const map: MappedField[] = [
  {
    locator: "first_name",
    key: { source: "contact", field: "firstName" },
    optionIndex: null,
    value: "Ada",
  },
  {
    locator: "authorized",
    key: { source: "setting", field: "work_authorization", qualifier: "United States" },
    optionIndex: 0,
    value: "Yes",
  },
  {
    locator: "why",
    key: { source: "answer", code: "why-this-role" },
    optionIndex: null,
    value: "I build tools people\nrely on.",
  },
  {
    locator: "cv",
    key: { source: "file", file: "resume" },
    optionIndex: null,
    value: "resume.pdf",
  },
];
const [mappedName, mappedAuth, mappedWhy, mappedCv] = map as [
  MappedField,
  MappedField,
  MappedField,
  MappedField,
];
const cvField = page.fields[3] as GenericField;

const pkg: GenericApplicationPackage = {
  packageId: "11111111-1111-4111-8111-111111111111",
  applicationId: "22222222-2222-4222-8222-222222222222",
  ats: "generic",
  applyUrl: "https://careers.example.com/jobs/42/apply",
  contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
  resume: { fileName: "resume.pdf", sha256: "a".repeat(64) },
  firstPage: { page, fields: map },
  laterPageValues: [
    { key: { source: "contact", field: "email" }, value: "ada@example.com", maxUses: 1 },
  ],
};

const refused = (input: unknown, fields: string[]) =>
  expect(parseGenericPackage(input)).toEqual({
    ok: false,
    error: { kind: "InvalidGenericPackage", fields },
  });

describe("parseGenericPackage", () => {
  it("accepts a package whose map fits its first page", () => {
    expect(parseGenericPackage(pkg)).toEqual({ ok: true, value: pkg });
  });

  it("refuses any ATS but generic, so a deterministic adapter's name can't ride along", () => {
    refused({ ...pkg, ats: "greenhouse" }, ["ats"]);
  });

  it("refuses an apply URL that isn't https", () => {
    refused({ ...pkg, applyUrl: "http://careers.example.com/apply" }, ["applyUrl"]);
  });

  it("refuses a value key that isn't one of the menu's kinds, naming the field not the value", () => {
    const fields = [{ ...mappedName, key: { source: "page", text: "free text" } }];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields.0.key.source"]);
  });

  it("refuses an answer key that isn't a canonical question", () => {
    const fields = [{ ...mappedWhy, key: { source: "answer", code: "why_this_role" } }];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields.0.key.code"]);
  });

  it("refuses a setting qualifier with surrounding spaces, which no stored qualifier has", () => {
    const key = { source: "setting", field: "work_authorization", qualifier: "United States " };
    refused({ ...pkg, firstPage: { page, fields: [{ ...mappedAuth, key }, mappedCv] } }, [
      "firstPage.fields.0.key.qualifier",
    ]);
  });

  it("refuses a mapped field that isn't on the page", () => {
    const fields = [{ ...mappedName, locator: "last_name" }];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields"]);
  });

  it("refuses a choice whose shown value isn't the option its index picks", () => {
    const fields = [{ ...mappedAuth, optionIndex: 1 }];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields"]);
  });

  it("refuses a value longer than its field allows, never cutting it", () => {
    const fields = [{ ...mappedWhy, value: "x".repeat(501) }];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields"]);
  });

  it("refuses the resume on a text field, and any other key on a file field", () => {
    const resumeOnText = [{ ...mappedName, key: { source: "file", file: "resume" } }];
    refused({ ...pkg, firstPage: { page, fields: resumeOnText } }, ["firstPage.fields"]);
    const nameOnFile = [{ ...mappedName, locator: "cv" }];
    refused({ ...pkg, firstPage: { page, fields: nameOnFile } }, ["firstPage.fields"]);
  });

  it("refuses a label or option holding a hidden character", () => {
    const hiddenLabel = { ...page, fields: [{ ...firstName, label: "First​name" }, cvField] };
    refused({ ...pkg, firstPage: { page: hiddenLabel, fields: [mappedName, mappedCv] } }, [
      "firstPage.page.fields.0.label",
    ]);
    const hiddenOption = {
      ...page,
      fields: [{ ...authorized, options: ["Yes‮", "No"] }, cvField],
    };
    refused({ ...pkg, firstPage: { page: hiddenOption, fields: [mappedCv] } }, [
      "firstPage.page.fields.0.options.0",
    ]);
  });

  it("refuses a value holding an invisible formatting character, but keeps line breaks", () => {
    const fields = [{ ...mappedWhy, value: "I build⁠ tools" }, mappedCv];
    refused({ ...pkg, firstPage: { page, fields } }, ["firstPage.fields.0.value"]);
  });

  it("refuses a map that takes neither the resume nor Paul's name and email", () => {
    refused({ ...pkg, firstPage: { page, fields: [mappedName, mappedAuth] } }, [
      "firstPage.fields",
    ]);
  });

  it("accepts a map with no resume that takes Paul's first name, last name and email", () => {
    const withNames = {
      ...page,
      fields: [
        firstName,
        { ...firstName, locator: "last_name", label: "Last name" },
        { ...firstName, locator: "email", label: "Email" },
      ],
    };
    const fields: MappedField[] = [
      mappedName,
      {
        ...mappedName,
        locator: "last_name",
        key: { source: "contact", field: "lastName" },
        value: "Example",
      },
      {
        ...mappedName,
        locator: "email",
        key: { source: "contact", field: "email" },
        value: "ada@example.com",
      },
    ];
    expect(parseGenericPackage({ ...pkg, firstPage: { page: withNames, fields } }).ok).toBe(true);
  });

  it("refuses the same later-page key twice", () => {
    const value = { key: { source: "file", file: "resume" }, value: "resume.pdf", maxUses: 1 };
    refused({ ...pkg, laterPageValues: [value, value] }, ["laterPageValues"]);
  });

  it("refuses a later-page value allowed more times than a run has pages", () => {
    const key = { source: "contact", field: "email" };
    refused({ ...pkg, laterPageValues: [{ key, value: "ada@example.com", maxUses: 11 }] }, [
      "laterPageValues.0.maxUses",
    ]);
  });

  it("refuses a key it doesn't know at the top level", () => {
    refused({ ...pkg, fields: {} }, [""]);
  });
});

describe("GenericFormPage", () => {
  it("allows a dropdown of up to 5,000 choices, any question, but not a radio group or past the page budget (NS-496)", () => {
    const options = Array.from({ length: 5000 }, (_, i) => `Place ${i}`);
    const long = { ...authorized, label: "Which university did you last attend?", options };
    const valid = (...fields: GenericField[]) =>
      GenericFormPageSchema.safeParse({ ...page, fields }).success;
    expect(valid(long)).toBe(true);
    expect(valid({ ...long, label: null })).toBe(true);
    expect(valid({ ...long, options: [...options, "Another place"] })).toBe(false);
    expect(valid({ ...long, kind: "radio_group" })).toBe(false);
    expect(valid({ ...long, kind: "radio_group", options: options.slice(0, 100) })).toBe(true);
    expect(valid({ ...long, kind: "radio_group", options: options.slice(0, 101) })).toBe(false);
    const oversized = Array.from({ length: 5 }, (_, i) => ({ ...long, locator: `school${i}` }));
    expect(valid(...oversized.slice(0, 4))).toBe(true);
    expect(valid(...oversized)).toBe(false);
  });

  it("refuses two fields with the same locator", () => {
    const parsed = GenericFormPageSchema.safeParse({ ...page, fields: [firstName, firstName] });
    expect(parsed.success).toBe(false);
  });

  it("refuses an action host that isn't a lowercase host name", () => {
    const parsed = GenericFormPageSchema.safeParse({ ...page, actionHost: "Careers.Example.com" });
    expect(parsed.success).toBe(false);
  });
});

describe("mapProblems", () => {
  it("names each problem by its code and the field's locator", () => {
    expect(
      mapProblems(page, [
        { ...mappedAuth, optionIndex: 5 },
        { ...mappedName, optionIndex: 0 },
        { ...mappedName, locator: "nowhere" },
      ]),
    ).toEqual([
      "option_mismatch:authorized",
      "option_on_free_text:first_name",
      "not_on_page:nowhere",
    ]);
  });

  it("finds nothing wrong with a map that fits", () => {
    expect(mapProblems(page, map)).toEqual([]);
  });
});

// A lookup box (NS-401): a combobox with no fixed options, like Ashby's location box.
const lookupPage: GenericFormPage = {
  actionHost: "jobs.ashbyhq.com",
  method: "post",
  fields: [
    {
      locator: "path:_systemfield_location",
      kind: "combobox",
      required: true,
      label: "Where are you currently located?",
      options: [],
      maxLength: null,
    },
  ],
};
const lookupMap = (over: Partial<MappedField> = {}): MappedField[] => [
  {
    locator: "path:_systemfield_location",
    key: { source: "setting", field: "current_location", qualifier: null },
    optionIndex: null,
    value: "Springfield, Ohio, United States",
    ...over,
  },
];

describe("mapProblems on a lookup box", () => {
  it("takes Paul's stored location as text", () => {
    expect(mapProblems(lookupPage, lookupMap())).toEqual([]);
  });

  it("refuses any other answer in a lookup box", () => {
    const contact = { source: "contact" as const, field: "email" as const };
    expect(mapProblems(lookupPage, lookupMap({ key: contact }))).toEqual([
      "lookup_key:path:_systemfield_location",
    ]);
  });

  it("refuses an option index in a lookup box, which has no options to pick", () => {
    expect(mapProblems(lookupPage, lookupMap({ optionIndex: 0 }))).toEqual([
      "option_on_lookup:path:_systemfield_location",
    ]);
  });
});

describe("fieldListSha256", () => {
  it("is the same for the same page", () => {
    expect(fieldListSha256(structuredClone(page))).toBe(fieldListSha256(page));
  });

  it("changes with each part it covers: host, method, locator, kind, label, options, required, max length and order", () => {
    const base = fieldListSha256(page);
    const rest = page.fields.slice(2);
    const changed = [
      { ...page, actionHost: "elsewhere.example.com" },
      { ...page, method: "get" as const },
      { ...page, fields: [{ ...firstName, locator: "given_name" }, authorized, ...rest] },
      { ...page, fields: [{ ...firstName, kind: "textarea" as const }, authorized, ...rest] },
      { ...page, fields: [{ ...firstName, label: "Given name" }, authorized, ...rest] },
      { ...page, fields: [firstName, { ...authorized, options: ["No", "Yes"] }, ...rest] },
      { ...page, fields: [{ ...firstName, required: false }, authorized, ...rest] },
      { ...page, fields: [{ ...firstName, maxLength: 50 }, authorized, ...rest] },
      { ...page, fields: [authorized, firstName, ...rest] },
    ].map(fieldListSha256);
    expect(changed.every((sha) => sha !== base)).toBe(true);
    expect(new Set(changed).size).toBe(changed.length);
  });

  it("throws on a page that doesn't parse, so a bad page never gets a hash", () => {
    expect(() => fieldListSha256({ ...page, fields: [firstName, firstName] })).toThrow();
  });
});

describe("sameFormAfterFill (NS-493)", () => {
  const ack = {
    locator: "ack",
    kind: "checkbox_group" as const,
    required: true,
    label: "I understand next steps come by email",
    options: ["I understand"],
    maxLength: null,
  };
  const opened = { ...page, fields: [...page.fields, ack] };
  const withField = (field: typeof ack | (typeof page.fields)[number]) => ({
    ...opened,
    fields: opened.fields.map((f) => (f.locator === field.locator ? field : f)),
  });

  it("is the same form when a box group Northstar filled stops being required", () => {
    const filled = new Set(["ack"]);
    const radio = { ...ack, kind: "radio_group" as const, options: ["Yes", "No"] };
    const radioOpened = withField(radio);
    expect([
      sameFormAfterFill(opened, withField({ ...ack, required: false }), filled),
      sameFormAfterFill(
        radioOpened,
        {
          ...radioOpened,
          fields: radioOpened.fields.map((f) =>
            f.locator === "ack" ? { ...radio, required: false } : f,
          ),
        },
        filled,
      ),
    ]).toEqual([true, true]);
  });

  it("is the same form when nothing changed", () => {
    expect(sameFormAfterFill(opened, structuredClone(opened), new Set())).toBe(true);
  });

  it("is a changed form when the group that stopped being required wasn't filled", () => {
    expect(sameFormAfterFill(opened, withField({ ...ack, required: false }), new Set())).toBe(
      false,
    );
  });

  it("is a changed form when a field becomes required, even one Northstar filled", () => {
    const optional = { ...opened, fields: [...page.fields, { ...ack, required: false }] };
    expect(sameFormAfterFill(optional, opened, new Set(["ack"]))).toBe(false);
  });

  it("is a changed form when a filled text field stops being required", () => {
    const first = opened.fields[0];
    if (!first) throw new Error("no field");
    expect(
      sameFormAfterFill(opened, withField({ ...first, required: false }), new Set([first.locator])),
    ).toBe(false);
  });

  it("is a changed form when the filled group's label, options or kind change too", () => {
    const filled = new Set(["ack"]);
    expect(
      sameFormAfterFill(
        opened,
        withField({ ...ack, kind: "radio_group" as const, required: false }),
        filled,
      ),
    ).toBe(false);
    expect(
      sameFormAfterFill(opened, withField({ ...ack, required: false, label: "Other" }), filled),
    ).toBe(false);
    expect(
      sameFormAfterFill(
        opened,
        withField({ ...ack, required: false, options: ["Yes", "No"] }),
        filled,
      ),
    ).toBe(false);
  });

  it("is a changed form when a field is added or removed", () => {
    const filled = new Set(["ack"]);
    expect(sameFormAfterFill(opened, page, filled)).toBe(false);
    expect(
      sameFormAfterFill(
        opened,
        { ...opened, fields: [...opened.fields, { ...ack, locator: "more" }] },
        filled,
      ),
    ).toBe(false);
  });
});

describe("genericPackageSha256", () => {
  it("changes with the apply URL, a label on the page, a mapped key, a value and a later-page value", () => {
    const base = genericPackageSha256(pkg);
    const relabelled = {
      ...page,
      fields: [{ ...firstName, label: "Given name" }, ...page.fields.slice(1)],
    };
    const lastName = { source: "contact" as const, field: "lastName" as const };
    const phone = { source: "contact" as const, field: "phone" as const };
    const changed = [
      { ...pkg, applyUrl: "https://careers.example.com/jobs/43/apply" },
      { ...pkg, firstPage: { page: relabelled, fields: map } },
      { ...pkg, firstPage: { page, fields: [{ ...mappedName, key: lastName }, mappedCv] } },
      { ...pkg, firstPage: { page, fields: [{ ...mappedName, value: "Ad" }, mappedCv] } },
      {
        ...pkg,
        laterPageValues: [...pkg.laterPageValues, { key: phone, value: "555-0100", maxUses: 1 }],
      },
    ].map(genericPackageSha256);
    expect(changed.every((sha) => sha !== base)).toBe(true);
    expect(new Set(changed).size).toBe(changed.length);
  });
});

describe("genericPackageSha256 and the account part (NS-322)", () => {
  const account = {
    tenantKey: "workday:globex",
    mode: "create" as const,
    email: "applicant+ns-abc123@example.com",
    noticeSha256: null,
  };

  it("leaves a package without an account part hashing as it did", () => {
    expect(genericPackageSha256({ ...pkg, account: undefined })).toBe(genericPackageSha256(pkg));
  });

  it("changes with the account part's presence, tenant, mode, email and notice", () => {
    const shas = [
      pkg,
      { ...pkg, account },
      { ...pkg, account: { ...account, tenantKey: "workday:initech" } },
      { ...pkg, account: { ...account, mode: "sign_in" as const } },
      { ...pkg, account: { ...account, email: "applicant+ns-xyz789@example.com" } },
      { ...pkg, account: { ...account, noticeSha256: "a".repeat(64) } },
    ].map(genericPackageSha256);
    expect(new Set(shas).size).toBe(shas.length);
  });

  it("refuses an account part with a bad tenant key, mode or extra field", () => {
    refused({ ...pkg, account: { ...account, tenantKey: "Workday Globex" } }, [
      "account.tenantKey",
    ]);
    refused({ ...pkg, account: { ...account, mode: "reset" } }, ["account.mode"]);
    refused({ ...pkg, account: { ...account, password: "x" } }, ["account"]);
  });
});

describe("genericHost", () => {
  it("gives the lowercase host of a plain https URL on a dotted public name", () => {
    expect(genericHost("https://Careers.Example.com/jobs/1?x=2")).toBe("careers.example.com");
  });

  it("refuses http, another port, credentials, an IP, localhost and a one-label host", () => {
    // Credentials set through the URL API, so no address-shaped text sits in the source.
    const withUser = new URL("https://careers.example.com/a");
    withUser.username = "user";
    const urls = [
      "http://careers.example.com/a",
      "https://careers.example.com:8443/a",
      withUser.href,
      "https://203.0.113.7/a",
      "https://[2001:db8::1]/a",
      "https://localhost/a",
      "https://app.localhost/a",
      "https://intranet/a",
      "not a url",
    ];
    expect(urls.map(genericHost)).toEqual(urls.map(() => null));
  });
});

describe("genericRequisitionTarget", () => {
  it("is the host and path, with no query, fragment or trailing slash", () => {
    expect(
      [
        "https://careers.example.com/jobs/42/apply/?ref=x#top",
        "https://CAREERS.example.com/jobs/42/apply",
      ].map(genericRequisitionTarget),
    ).toEqual(["careers.example.com/jobs/42/apply", "careers.example.com/jobs/42/apply"]);
  });

  it("is null for a URL the general filler may never go to", () => {
    expect(genericRequisitionTarget("https://localhost/apply")).toBeNull();
  });
});

describe("a full name (NS-401)", () => {
  const contact = { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null };
  const mapped = (field: "firstName" | "lastName" | "fullName" | "email"): MappedField => ({
    locator: field,
    key: { source: "contact", field },
    optionIndex: null,
    value: "x",
  });

  it("is Paul's stored first and last name joined by a space", () => {
    expect(contactValue({ ...contact, firstName: " Ada ", lastName: "Example " }, "fullName")).toBe(
      "Ada Example",
    );
  });

  it("is none when either part is blank", () => {
    expect(contactValue({ ...contact, lastName: "  " }, "fullName")).toBeNull();
  });

  it("with an email is no application on its own, since that is a newsletter's whole shape", () => {
    expect([
      isApplicationShaped([mapped("fullName"), mapped("email")]),
      isApplicationShaped([mapped("firstName"), mapped("lastName"), mapped("email")]),
    ]).toEqual([false, true]);
  });
});

describe("the Oracle part (NS-391 slice 4)", () => {
  const oraclePkg: GenericApplicationPackage = {
    ...pkg,
    applyUrl:
      "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001",
    firstPage: {
      page: oracleEmailPage("acme.fa.us2.oraclecloud.com"),
      fields: [
        {
          locator: ORACLE_EMAIL_LOCATOR,
          key: { source: "contact", field: "email" },
          optionIndex: null,
          value: "ada@example.com",
        },
      ],
    },
    laterPageValues: [
      { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
      { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
      { key: { source: "file", file: "resume" }, value: "resume.pdf", maxUses: 1 },
    ],
    oracle: { tenantKey: "oracle:acme", signature: "Ada Example" },
  };

  it("accepts the email step with the sections' first name, last name and resume", () => {
    expect(parseGenericPackage(oraclePkg)).toEqual({ ok: true, value: oraclePkg });
  });

  it("refuses an Oracle package whose values leave out the resume", () => {
    const later = oraclePkg.laterPageValues.slice(0, 2);
    refused({ ...oraclePkg, laterPageValues: later }, ["firstPage.fields"]);
    expect(oracleShapeProblems({ ...oraclePkg, laterPageValues: later })).toEqual([
      "missing:file:resume",
    ]);
  });

  it("refuses an Oracle package whose first page is any page but the email step", () => {
    expect(oracleShapeProblems({ ...oraclePkg, firstPage: pkg.firstPage })).toEqual([
      "email_page",
      "email_map",
    ]);
  });

  it("refuses an Oracle package with an account part: the code is the sign-in", () => {
    const account = {
      tenantKey: "oracle:acme",
      mode: "sign_in" as const,
      email: "ada@example.com",
      noticeSha256: null,
    };
    expect(oracleShapeProblems({ ...oraclePkg, account })).toEqual(["account_part"]);
  });

  it("refuses Paul's full name among the values: those are the e-signature's words", () => {
    const later = [
      ...oraclePkg.laterPageValues,
      {
        key: { source: "contact" as const, field: "fullName" as const },
        value: "Ada Example",
        maxUses: 1,
      },
    ];
    expect(oracleShapeProblems({ ...oraclePkg, laterPageValues: later })).toEqual([
      "full_name_value",
    ]);
  });

  it("refuses a setting the recorded sections don't ask, and keeps the ones they do", () => {
    const setting = (field: "salary_expectation" | "needs_sponsorship") => ({
      key: { source: "setting" as const, field, qualifier: null },
      value: "no",
      maxUses: 1,
    });
    const later = [
      ...oraclePkg.laterPageValues,
      setting("salary_expectation"),
      setting("needs_sponsorship"),
    ];
    expect(oracleShapeProblems({ ...oraclePkg, laterPageValues: later })).toEqual([
      "setting:salary_expectation",
    ]);
  });

  it("allows 'worked here before' only for the job's own company, spacing and case aside", () => {
    expect([
      oracleSettingAllowed("previously_employed", " example  corp ", "Example Corp"),
      oracleSettingAllowed("previously_employed", "Initech", "Example Corp"),
      oracleSettingAllowed("previously_employed", "Example Corp", null),
      oracleSettingAllowed("needs_sponsorship", null, null),
      oracleSettingAllowed("salary_expectation", null, "Example Corp"),
    ]).toEqual([true, false, false, true, false]);
  });

  it("refuses a tenant key that isn't an Oracle one", () => {
    refused({ ...oraclePkg, oracle: { tenantKey: "workday:acme", signature: null } }, [
      "oracle.tenantKey",
    ]);
  });

  it("refuses a signature holding a hidden character", () => {
    refused({ ...oraclePkg, oracle: { tenantKey: "oracle:acme", signature: "Ada​Example" } }, [
      "oracle.signature",
    ]);
  });

  it("still refuses a package without the part whose page isn't an application", () => {
    const { oracle: _oracle, ...plain } = oraclePkg;
    refused(plain, ["firstPage.fields"]);
  });

  it("leaves a package without the part hashing as it did, and changes with its signature", () => {
    expect(genericPackageSha256({ ...pkg, oracle: undefined })).toBe(genericPackageSha256(pkg));
    const other = {
      ...oraclePkg,
      oracle: { tenantKey: "oracle:acme", signature: "Ada B Example" },
    };
    expect(genericPackageSha256(other)).not.toBe(genericPackageSha256(oraclePkg));
  });
});

describe("laterValueNeedsTick (NS-162 slice 2, ADR-0034 item 6)", () => {
  it("needs no tick for a plain setting with no qualifier", () => {
    expect(
      LATER_PAGE_PLAIN_FIELDS.map((field) =>
        laterValueNeedsTick({ source: "setting", field, qualifier: null }),
      ),
    ).toEqual(LATER_PAGE_PLAIN_FIELDS.map(() => false));
  });

  it("needs a tick for APPLY-012 fields, keyed fields and eligibility questions", () => {
    expect(
      (
        [
          ["work_authorization", "United States"],
          ["needs_sponsorship", null],
          ["salary_expectation", null],
          ["years_of_experience", "Go"],
          ["previously_employed", "Acme"],
          ["age_18_or_older", null],
        ] as const
      ).map(([field, qualifier]) => laterValueNeedsTick({ source: "setting", field, qualifier })),
    ).toEqual([true, true, true, true, true, true]);
  });

  it("needs a tick for a plain field with a qualifier and for a banked answer, not for contact or file", () => {
    expect([
      laterValueNeedsTick({ source: "setting", field: "notice_period", qualifier: "Acme" }),
      laterValueNeedsTick({ source: "answer", code: "why-company" }),
      laterValueNeedsTick({ source: "contact", field: "email" }),
      laterValueNeedsTick({ source: "file", file: "resume" }),
    ]).toEqual([true, true, false, false]);
  });
});

describe("the cover letter (NS-390)", () => {
  const letterPage: GenericFormPage = {
    ...page,
    fields: [
      ...page.fields,
      {
        locator: "letter",
        kind: "file",
        required: true,
        label: "Cover letter",
        options: [],
        maxLength: null,
      },
    ],
  };
  const letterField: MappedField = {
    locator: "letter",
    key: { source: "file", file: "cover_letter" },
    optionIndex: null,
    value: "letter.pdf",
  };
  const coverLetter = { fileName: "letter.pdf", sha256: "b".repeat(64) };
  const withLetter: GenericApplicationPackage = {
    ...pkg,
    coverLetter,
    firstPage: { page: letterPage, fields: [...map, letterField] },
  };

  it("accepts a package whose letter a first-page field takes", () => {
    expect(parseGenericPackage(withLetter)).toEqual({ ok: true, value: withLetter });
  });

  it("refuses a field that takes a letter the package doesn't name", () => {
    const { coverLetter: _, ...without } = withLetter;
    refused(without, ["coverLetter"]);
  });

  it("refuses a letter no field takes", () => {
    refused({ ...pkg, coverLetter }, ["coverLetter"]);
  });

  it("refuses a letter field whose value isn't the letter's own name", () => {
    const fields = [...map, { ...letterField, value: "other.pdf" }];
    refused({ ...withLetter, firstPage: { page: letterPage, fields } }, ["firstPage.fields"]);
  });

  it("refuses a second box taking the same letter", () => {
    const twice: GenericFormPage = {
      ...letterPage,
      fields: [...letterPage.fields, { ...(letterPage.fields[4] as GenericField), locator: "l2" }],
    };
    const fields = [...map, letterField, { ...letterField, locator: "l2" }];
    refused({ ...withLetter, firstPage: { page: twice, fields } }, ["coverLetter"]);
  });

  it("refuses a letter on a later page, which Paul never saw", () => {
    refused(
      {
        ...withLetter,
        laterPageValues: [
          { key: { source: "file", file: "cover_letter" }, value: "letter.pdf", maxUses: 1 },
        ],
      },
      ["laterPageValues"],
    );
  });

  it("adds no letter part to a package without one, so its hash is unchanged", () => {
    const parsed = parseGenericPackage(pkg);
    expect(parsed.ok && Object.hasOwn(parsed.value, "coverLetter")).toBe(false);
  });

  it("covers the letter in the hash, so another letter is another approval", () => {
    const other = { ...withLetter, coverLetter: { ...coverLetter, sha256: "c".repeat(64) } };
    expect(genericPackageSha256(other)).not.toBe(genericPackageSha256(withLetter));
  });

  it("never counts a letter box alone as an application", () => {
    expect([isApplicationShaped([letterField]), isApplicationShaped([mappedCv])]).toEqual([
      false,
      true,
    ]);
  });
});

describe("an answer to the field's own question (NS-374 item 10)", () => {
  const own = (locator: string, value: string): MappedField => ({
    locator,
    key: { source: "this_application" },
    optionIndex: null,
    value,
  });

  it("takes text or one exact option and refuses a choice without its index", () => {
    expect([
      mapProblems(page, [own("first_name", "Test")]),
      mapProblems(page, [own("authorized", "Yes")]),
      mapProblems(page, [{ ...own("authorized", "Yes"), optionIndex: 0 }]),
    ]).toEqual([[], ["option_mismatch:authorized"], []]);
  });

  it("is never a later page's value without a tick, and counts as one key", () => {
    expect([
      laterValueNeedsTick({ source: "this_application" }),
      valueKeyId({ source: "this_application" }),
    ]).toEqual([true, "this_application"]);
  });
});

describe("an address key (NS-391 slice 4b)", () => {
  it("has its own id by the part of the address it names", () => {
    expect(valueKeyId({ source: "address", field: "postalCode" })).toBe("address:postalCode");
  });

  it("needs no tick, as a contact detail needs none", () => {
    expect(laterValueNeedsTick({ source: "address", field: "city" })).toBe(false);
  });
});

describe("Paul's own answer on a checkbox group (NS-489)", () => {
  const box = (options: string[]): GenericFormPage => ({
    actionHost: "careers.example.com",
    method: "post",
    fields: [
      {
        locator: "ack",
        kind: "checkbox_group",
        required: true,
        label: "Stay Connected",
        options,
        maxLength: null,
      },
    ],
  });
  const tick: MappedField = {
    locator: "ack",
    key: { source: "this_application" },
    optionIndex: 0,
    value: "I understand.",
  };

  // NS-498: several boxes ticked by one answer of Paul's, its labels one per line.
  it("takes several boxes only as exactly the ones the answer's text names", () => {
    const page = box(["English", "French", "German"]);
    const several: MappedField = {
      locator: "ack",
      key: { source: "this_application" },
      optionIndex: null,
      optionIndexes: [0, 2],
      value: "English\nGerman",
    };
    const problem = ["option_mismatch:ack"];
    expect(mapProblems(page, [several])).toEqual([]);
    expect(mapProblems(page, [{ ...several, optionIndexes: [0, 1] }])).toEqual(problem);
    expect(mapProblems(page, [{ ...several, optionIndexes: [2, 0] }])).toEqual(problem);
    expect(mapProblems(page, [{ ...several, optionIndex: 0 }])).toEqual(problem);
    expect(mapProblems(page, [{ ...several, value: "German\nEnglish" }])).toEqual(problem);
    expect(
      mapProblems(page, [{ ...several, key: { source: "answer", code: "why-this-company" } }]),
    ).toEqual(problem);
  });

  it("offers a group of several only when every label is clear and distinct", () => {
    const group = (options: string[]) => takesSeveralChoices({ kind: "checkbox_group", options });
    expect([
      group(["English", "French"]),
      group(["English"]),
      group(["English", "english"]),
      // A Cyrillic о.
      group(["English", "Nоne"]),
      group(["English", "French\nGerman"]),
      group(Array.from({ length: 51 }, (_, i) => `Language ${i}`)),
      takesSeveralChoices({ kind: "radio_group", options: ["Yes", "No"] }),
    ]).toEqual([true, false, false, false, false, false, false]);
  });

  it("takes a group of one box like a pick-one field, and no larger group", () => {
    expect([
      takesOwnChoice({ kind: "checkbox_group", options: ["I understand."] }),
      takesOwnChoice({ kind: "checkbox_group", options: ["I understand.", "Email me."] }),
      takesOwnChoice({ kind: "radio_group", options: ["Yes", "No"] }),
      takesOwnChoice({ kind: "text", options: [] }),
    ]).toEqual([true, false, true, false]);
  });

  it("passes the package check on one box and refuses it on two", () => {
    expect(mapProblems(box(["I understand."]), [tick])).toEqual([]);
    expect(mapProblems(box(["I understand.", "Email me."]), [tick])).toEqual([
      "own_answer_kind:ack",
    ]);
  });
});
