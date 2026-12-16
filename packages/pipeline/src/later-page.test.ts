import { randomUUID } from "node:crypto";
import { type Db, setProfileSetting } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import {
  CandidateId,
  type ContactDetails,
  type GenericField,
  type GenericFormPage,
  type LaterPageValue,
  valueKeyId,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MapContext } from "./generic.js";
import {
  laterPageValuesFor,
  mapLaterPage,
  mapStoredLaterPage,
  tickableLaterAnswers,
  tickableLaterValues,
} from "./later-page.js";

// A general filler form's later pages (NS-162, ADR-0034 item 6): filled only from the approved
// list, by code's own reading of each label. Synthetic data only.

const CONTACT: ContactDetails = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: "+1 555 0100",
};
const AUTH_LABEL = "Are you legally authorized to work in the United States?";
const AUTH_KEY = {
  source: "setting",
  field: "work_authorization",
  qualifier: "United States",
} as const;
const PHONE_KEY = { source: "contact", field: "phone" } as const;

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
const ctx: MapContext = {
  contact: CONTACT,
  resume: { fileName: "Test-Person-resume.pdf", sha256: "a".repeat(64) },
  settings: [{ field: "work_authorization", qualifier: "United States", value: "yes" }],
  bank: new Map(),
  company: "Example Corp",
};
const listed = (key: LaterPageValue["key"], value: string, maxUses = 1): LaterPageValue => ({
  key,
  value,
  maxUses,
});
const NONE = new Map<string, number>();

describe("mapLaterPage", () => {
  it("fills a later page's fields from the approved list with exactly the approved values", () => {
    const p = page(
      field({ locator: "ph", label: "Phone number" }),
      field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Yes", "No"] }),
    );
    const mapped = mapLaterPage(
      p,
      [listed(PHONE_KEY, "+1 555 0100"), listed(AUTH_KEY, "Yes")],
      NONE,
      ctx,
    );
    expect(mapped).toEqual({
      fields: [
        { locator: "ph", key: PHONE_KEY, optionIndex: null, value: "+1 555 0100" },
        { locator: "auth", key: AUTH_KEY, optionIndex: 0, value: "Yes" },
      ],
      missing: [],
    });
  });

  it("uses only the approved address on a later page with reworded labels", () => {
    const address = {
      country: "United States",
      region: "NY",
      city: "Example City",
      postalCode: "10001",
      county: null,
      addressLine1: "1 Example Street",
      addressLine2: null,
    };
    const p = page(
      field({
        locator: "country",
        kind: "select",
        label: "Country / Region",
        options: ["Canada", "United States"],
      }),
      field({
        locator: "region",
        kind: "select",
        label: "State or province",
        options: ["NY", "NJ"],
      }),
      field({ locator: "postal", label: "ZIP / Postal Code" }),
    );
    const values = [
      listed({ source: "address", field: "country" }, "United States"),
      listed({ source: "address", field: "region" }, "NJ"),
    ];
    expect(mapLaterPage(p, values, NONE, { ...ctx, address })).toEqual({
      fields: [
        {
          locator: "country",
          key: { source: "address", field: "country" },
          optionIndex: 1,
          value: "United States",
        },
      ],
      missing: ["region", "postal"],
    });
  });

  it("leaves a required field missing when its key isn't on the list, though Paul's settings could answer it", () => {
    const p = page(
      field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Yes", "No"] }),
    );
    expect(mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0100")], NONE, ctx)).toEqual({
      fields: [],
      missing: ["auth"],
    });
  });

  it("never fills a value that differs from the approved one", () => {
    const p = page(field({ locator: "ph", label: "Phone number" }));
    expect(mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0199")], NONE, ctx).missing).toEqual(["ph"]);
  });

  it("takes only an option equal to the value, never a Yes/No first-word pick, on a later page", () => {
    const p = page(
      field({
        locator: "auth",
        kind: "radio_group",
        label: AUTH_LABEL,
        options: ["Yes, I am authorized", "No"],
      }),
    );
    expect(mapLaterPage(p, [listed(AUTH_KEY, "Yes")], NONE, ctx).missing).toEqual(["auth"]);
  });

  it("fills a key once a page, leaving its second field missing", () => {
    const p = page(
      field({ locator: "ph1", label: "Phone number" }),
      field({ locator: "ph2", label: "Mobile phone" }),
    );
    const mapped = mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0100", 3)], NONE, ctx);
    expect([mapped.fields.map((f) => f.locator), mapped.missing]).toEqual([["ph1"], ["ph2"]]);
  });

  it("stops filling a key once it has used its maxUses on earlier pages", () => {
    const p = page(field({ locator: "ph", label: "Phone number" }));
    const used = new Map([[valueKeyId(PHONE_KEY), 1]]);
    expect(mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0100")], used, ctx).missing).toEqual(["ph"]);
    expect(mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0100", 2)], used, ctx).missing).toEqual([]);
  });

  it("lists only required fields as missing, and fills nothing it can't read", () => {
    const p = page(
      field({ locator: "notes", kind: "textarea", label: "Anything else?", required: false }),
      field({ locator: "q", label: "What is your favourite colour?" }),
    );
    expect(mapLaterPage(p, [listed(PHONE_KEY, "+1 555 0100")], NONE, ctx)).toEqual({
      fields: [],
      missing: ["q"],
    });
  });

  it("names a key the same whatever order its fields are written in", () => {
    expect(
      valueKeyId({ qualifier: "United States", field: "work_authorization", source: "setting" }),
    ).toBe(valueKeyId(AUTH_KEY));
  });
});

describe("laterPageValuesFor (NS-162 slice 2)", () => {
  const RELOCATE = { field: "willing_to_relocate", qualifier: "", value: "yes" };
  const LINKEDIN = {
    field: "linkedin_url",
    qualifier: "",
    value: "https://www.linkedin.com/in/test-person",
  };

  it("lists each stored plain setting once, as code reads it, in a fixed order", () => {
    expect(laterPageValuesFor([LINKEDIN, RELOCATE, ...ctx.settings], [])).toEqual([
      listed({ source: "setting", field: "willing_to_relocate", qualifier: null }, "Yes"),
      listed({ source: "setting", field: "linkedin_url", qualifier: null }, LINKEDIN.value),
    ]);
  });

  it("never lists an APPLY-012, keyed or eligibility setting", () => {
    expect(
      laterPageValuesFor(
        [
          ...ctx.settings,
          { field: "needs_sponsorship", qualifier: "", value: "no" },
          { field: "salary_expectation", qualifier: "", value: "150000" },
          { field: "years_of_experience", qualifier: "Go", value: "5" },
          { field: "age_18_or_older", qualifier: "", value: "yes" },
        ],
        [],
      ),
    ).toEqual([]);
  });

  it("leaves out a setting page 1 already used", () => {
    const used = {
      locator: "relocate",
      key: { source: "setting" as const, field: "willing_to_relocate" as const, qualifier: null },
      optionIndex: null,
      value: "Yes",
    };
    expect(laterPageValuesFor([RELOCATE], [used])).toEqual([]);
  });

  it("leaves out a stored value the package would refuse, listing the rest", () => {
    const hidden = { field: "referral_source", qualifier: "", value: "A\u200Bfriend" };
    expect(laterPageValuesFor([hidden, RELOCATE], [])).toEqual([
      listed({ source: "setting", field: "willing_to_relocate", qualifier: null }, "Yes"),
    ]);
  });

  it("leaves out a rendering the Gate wouldn't accept", () => {
    expect(
      laterPageValuesFor([{ field: "work_arrangement", qualifier: "", value: "onsite" }], []),
    ).toEqual([]);
  });

  it("lists a value a later page's own reading fills exactly", () => {
    const values = laterPageValuesFor([RELOCATE], []);
    const later = page(field({ locator: "move", label: "Are you willing to relocate?" }));
    const mapped = mapLaterPage(later, values, NONE, { ...ctx, settings: [RELOCATE] });
    expect([mapped.fields.map((f) => [f.locator, f.value]), mapped.missing]).toEqual([
      [["move", "Yes"]],
      [],
    ]);
  });
});

describe("tickableLaterValues (NS-162 slice 3)", () => {
  const SPONSOR = { field: "needs_sponsorship", qualifier: "", value: "no" };
  const GO_YEARS = { field: "years_of_experience", qualifier: "Go", value: "5" };
  const NOTICE = { field: "notice_period", qualifier: "", value: "2 weeks" };

  it("offers each stored setting that needs a tick, with its question, never a plain one", () => {
    expect(tickableLaterValues([SPONSOR, GO_YEARS, NOTICE, ...ctx.settings], [], [])).toEqual([
      {
        value: listed({ source: "setting", field: "needs_sponsorship", qualifier: null }, "No"),
        question: "Will you now or in the future require visa sponsorship?",
      },
      {
        value: listed({ source: "setting", field: "years_of_experience", qualifier: "Go" }, "5"),
        question: "How many years of experience do you have with Go?",
      },
      {
        value: listed(AUTH_KEY, "Yes"),
        question: "Are you legally authorized to work in United States?",
      },
    ]);
  });

  it("leaves out a key page 1 used or the list already holds", () => {
    const used = { locator: "auth", key: AUTH_KEY, optionIndex: 0, value: "Yes" };
    const already = listed(
      { source: "setting", field: "needs_sponsorship", qualifier: null },
      "No",
    );
    expect(tickableLaterValues([SPONSOR, ...ctx.settings], [used], [already])).toEqual([]);
  });

  it("offers a keyed value a later page's own reading fills exactly once ticked", () => {
    const ticked = tickableLaterValues([GO_YEARS], [], []);
    const later = page(
      field({ locator: "go", label: "How many years of experience do you have with Go?" }),
    );
    const mapped = mapLaterPage(
      later,
      ticked.map((t) => t.value),
      NONE,
      { ...ctx, settings: [GO_YEARS] },
    );
    expect([mapped.fields.map((f) => [f.locator, f.value]), mapped.missing]).toEqual([
      [["go", "5"]],
      [],
    ]);
  });

  it("offers a value a later page's own reading fills exactly once ticked", () => {
    const [ticked] = tickableLaterValues([SPONSOR], [], []);
    const later = page(
      field({
        locator: "visa",
        kind: "select",
        label: "Will you now or in the future require visa sponsorship?",
        options: ["Yes", "No"],
      }),
    );
    const mapped = mapLaterPage(later, ticked ? [ticked.value] : [], NONE, {
      ...ctx,
      settings: [SPONSOR],
    });
    expect([mapped.fields.map((f) => [f.locator, f.value]), mapped.missing]).toEqual([
      [["visa", "No"]],
      [],
    ]);
  });
});

// The first PGlite reads in a file warm the database up, which took over 6 s on a busy CI runner
// (as run-read.test.ts found): these tests get 30 s, like those.
describe("mapStoredLaterPage (the worker's binding)", { timeout: 30_000 }, () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = await createTestDb());
  });
  afterEach(() => close());

  const p = page(
    field({ locator: "auth", kind: "select", label: AUTH_LABEL, options: ["Yes", "No"] }),
  );
  const input = (candidateId: CandidateId, applicationId: string) => ({
    candidateId,
    applicationId,
    page: p,
    values: [listed(AUTH_KEY, "Yes")],
    used: NONE,
    contact: CONTACT,
    resume: ctx.resume,
  });

  it("maps a later page from Paul's stored settings", async () => {
    const seeded = await seedApplication(db, "submitting");
    const candidateId = CandidateId.parse(seeded.candidateId);
    await setProfileSetting(db, {
      candidateId,
      field: "work_authorization",
      qualifier: "United States",
      value: "yes",
    });
    const mapped = await mapStoredLaterPage(db, input(candidateId, seeded.applicationId));
    expect([mapped.fields.map((f) => [f.locator, f.value]), mapped.missing]).toEqual([
      [["auth", "Yes"]],
      [],
    ]);
  });

  it("maps nothing, every required field missing, for an application it can't read", async () => {
    const seeded = await seedApplication(db, "submitting");
    const candidateId = CandidateId.parse(seeded.candidateId);
    expect(await mapStoredLaterPage(db, input(candidateId, randomUUID()))).toEqual({
      fields: [],
      missing: ["auth"],
    });
  });
});

describe("tickableLaterAnswers (NS-162 slice 3c)", () => {
  const bank = new Map([
    [
      "why-this-company",
      {
        shortText: "I like {company}.",
        longText: "I want to build tools at {company} because I use them every day.",
        answerId: "a-1",
        version: 1,
      },
    ],
    [
      "about-yourself",
      { shortText: "I build backend services.", longText: null, answerId: "a-2", version: 2 },
    ],
  ]);

  it("offers each banked answer with its whole long text and its question, company filled", () => {
    expect(tickableLaterAnswers(bank, "Example Corp", [], [])).toEqual([
      {
        value: listed({ source: "answer", code: "about-yourself" }, "I build backend services."),
        question: "Tell us about yourself.",
      },
      {
        value: listed(
          { source: "answer", code: "why-this-company" },
          "I want to build tools at Example Corp because I use them every day.",
        ),
        question: "Why do you want to work at Example Corp?",
      },
    ]);
  });

  it("lets a later page fill exactly the ticked long text, and leaves a box too short for it missing", () => {
    const [why] = tickableLaterAnswers(bank, "Example Corp", [], []).filter(
      (t) => t.value.key.source === "answer" && t.value.key.code === "why-this-company",
    );
    if (why === undefined) throw new Error("no why-this-company answer offered");
    const label = "Why do you want to work at Example Corp?";
    const withBank = { ...ctx, bank };
    const roomy = page(field({ locator: "why", kind: "textarea", label }));
    const short = page(field({ locator: "why", kind: "textarea", label, maxLength: 40 }));
    expect([
      mapLaterPage(roomy, [why.value], NONE, withBank),
      mapLaterPage(short, [why.value], NONE, withBank),
    ]).toEqual([
      {
        fields: [{ locator: "why", key: why.value.key, optionIndex: null, value: why.value.value }],
        missing: [],
      },
      { fields: [], missing: ["why"] },
    ]);
  });

  it("leaves out an answer page 1 used or the list holds, and one it can't fill for the company", () => {
    const used = {
      locator: "about",
      key: { source: "answer" as const, code: "about-yourself" as const },
      optionIndex: null,
      value: "I build backend services.",
    };
    expect([
      tickableLaterAnswers(bank, "Example Corp", [used], []).map((t) => t.value.key),
      tickableLaterAnswers(bank, null, [], []).map((t) => t.value.key),
    ]).toEqual([
      [{ source: "answer", code: "why-this-company" }],
      [{ source: "answer", code: "about-yourself" }],
    ]);
  });
});
