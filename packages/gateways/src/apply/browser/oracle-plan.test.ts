import type { LaterPageValue, ValueKey } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { OracleField } from "./oracle-collect.js";
import { type KeyForQuestion, phoneCodeRow, planOracleSection } from "./oracle-plan.js";

// Planning one Oracle section (NS-391 slice 3c): only approved values, only by the recorded rules.
// Invented people and questions only.

const text = (
  block: OracleField["block"],
  locator: string,
  required = true,
  maxLength: number | null = null,
): OracleField => ({
  block,
  locator,
  kind: "text",
  required,
  label: locator,
  options: [],
  maxLength,
  filled: false,
});
const question = (locator: string, label: string, required = true): OracleField => ({
  block: "disqualification-questions",
  locator,
  kind: "yes_no",
  required,
  label,
  options: ["Yes", "No"],
  maxLength: null,
  filled: false,
});

const AUTH: ValueKey = {
  source: "setting",
  field: "work_authorization",
  qualifier: "United States",
};
const SPONSOR: ValueKey = { source: "setting", field: "needs_sponsorship", qualifier: null };
const VALUES: LaterPageValue[] = [
  { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
  { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
  { key: { source: "contact", field: "fullName" }, value: "Ada Example", maxUses: 1 },
  { key: { source: "contact", field: "phone" }, value: "555 0100", maxUses: 1 },
  { key: AUTH, value: "Yes", maxUses: 1 },
  { key: SPONSOR, value: "No", maxUses: 1 },
];
const APPROVED = { values: VALUES, signature: "Ada Example" };

// A stand-in for the pipeline's rule: two known questions, everything else unanswered.
const keyFor: KeyForQuestion = (label) =>
  label === "Are you authorized to work in the United States?"
    ? AUTH
    : label === "Will you require sponsorship?"
      ? SPONSOR
      : null;

const BASIC = "personal-information-basic";

describe("planOracleSection", () => {
  it("types the recorded name and phone boxes from the approved contact details", () => {
    const fields = [
      text(BASIC, "firstName"),
      text(BASIC, "lastName"),
      text(BASIC, "middleNames", false),
      text(BASIC, "phone", false),
    ];
    const plan = planOracleSection(fields, APPROVED, keyFor);
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "type", locator: "firstName", value: "Ada" },
      { kind: "type", locator: "lastName", value: "Example" },
      { kind: "type", locator: "phone", value: "555 0100" },
    ]);
  });

  it("types the package's signature into Preferred Full Name, never a value from the list (slice 4c)", () => {
    const box = { ...text(BASIC, "namInformation15"), label: "Preferred Full Name" };
    const plan = planOracleSection([box], APPROVED, keyFor);
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "type", locator: "namInformation15", value: "Ada Example" },
    ]);
  });

  it("gives Preferred Full Name nothing under another label, or with no signature", () => {
    const relabelled = { ...text(BASIC, "namInformation15"), label: "Preferred Name" };
    const named = { ...text(BASIC, "namInformation15"), label: "Preferred Full Name" };
    const stop = { kind: "stop", missing: ["namInformation15"], prefilled: [] };
    expect([
      planOracleSection([relabelled], APPROVED, keyFor),
      planOracleSection([named], { ...APPROVED, signature: null }, keyFor),
    ]).toEqual([stop, stop]);
  });

  it("answers an employer question only with the approved setting the canon names", () => {
    const fields = [
      question("q-1", "Are you authorized to work in the United States?"),
      question("q-2", "Will you require sponsorship?"),
    ];
    const plan = planOracleSection(fields, APPROVED, keyFor);
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "answer", locator: "q-1", option: "Yes" },
      { kind: "answer", locator: "q-2", option: "No" },
    ]);
  });

  it("stops before Submit on a required question nothing approved answers, naming its box only", () => {
    const fields = [
      question("q-1", "Are you authorized to work in the United States?"),
      question("q-3", "Have you ever lived on the moon?"),
      question("q-4", "Do you like cats?", false),
    ];
    expect(planOracleSection(fields, APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: ["q-3"],
      prefilled: [],
    });
  });

  it("never answers a question whose approved value isn't exactly Yes or No", () => {
    const values = VALUES.map((v) => (v.key === SPONSOR ? { ...v, value: "no" } : v));
    const fields = [question("q-2", "Will you require sponsorship?")];
    expect(planOracleSection(fields, { ...APPROVED, values }, keyFor)).toEqual({
      kind: "stop",
      missing: ["q-2"],
      prefilled: [],
    });
  });

  it("signs only the e-signature block's name box, with the package's signature", () => {
    const fields = [text("apply-flow-e-signature", "fullName")];
    const signed = planOracleSection(fields, APPROVED, keyFor);
    const unsigned = planOracleSection(fields, { ...APPROVED, signature: null }, keyFor);
    expect([signed.kind === "fill" ? signed.actions : signed, unsigned]).toEqual([
      [{ kind: "type", locator: "fullName", value: "Ada Example" }],
      { kind: "stop", missing: ["fullName"], prefilled: [] },
    ]);
  });

  it("leaves an unknown box alone, and stops on one that is required", () => {
    const fields = [text(BASIC, "nickname", false), text(BASIC, "ssn")];
    expect(planOracleSection(fields, APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: ["ssn"],
      prefilled: [],
    });
  });

  it("never cuts a value longer than its box allows", () => {
    const fields = [text(BASIC, "firstName", true, 2)];
    expect(planOracleSection(fields, APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: ["firstName"],
      prefilled: [],
    });
  });

  it("uses an approved value no more often than the package allows, across sections", () => {
    const first = planOracleSection([text(BASIC, "firstName")], APPROVED, keyFor);
    if (first.kind !== "fill") throw new Error("first section stopped");
    const again = planOracleSection([text(BASIC, "firstName")], APPROVED, keyFor, first.uses);
    expect(again).toEqual({ kind: "stop", missing: ["firstName"], prefilled: [] });
  });

  it("counts no use for a field it ends up leaving empty", () => {
    const plan = planOracleSection([text(BASIC, "firstName", false, 2)], APPROVED, keyFor);
    expect(plan.kind === "fill" ? [...plan.uses] : plan).toEqual([]);
  });

  it("stops on an optional field the site already answered, which Paul never approved", () => {
    const fields = [
      text(BASIC, "firstName"),
      { ...text(BASIC, "middleNames", false), filled: true },
      { ...text(BASIC, "suffix", false), filled: false },
    ];
    expect(planOracleSection(fields, APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: [],
      prefilled: ["middleNames"],
    });
  });

  it("overwrites a field it fills even when the site had answered it", () => {
    const plan = planOracleSection(
      [{ ...text(BASIC, "firstName"), filled: true }],
      APPROVED,
      keyFor,
    );
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "type", locator: "firstName", value: "Ada" },
    ]);
  });

  it("gives Paul's name only to the recorded contact block's boxes", () => {
    const fields = [text("diversity", "firstName")];
    expect(planOracleSection(fields, APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: ["firstName"],
      prefilled: [],
    });
  });

  const ADDRESS = "personal-information-address-v2";
  const combo = (block: OracleField["block"], locator: string): OracleField => ({
    ...text(block, locator),
    kind: "combobox",
  });
  const WITH_ADDRESS = {
    ...APPROVED,
    values: [
      ...VALUES,
      {
        key: { source: "address" as const, field: "country" as const },
        value: "United States",
        maxUses: 1,
      },
      {
        key: { source: "address" as const, field: "addressLine1" as const },
        value: "1 Example Street",
        maxUses: 1,
      },
      {
        key: { source: "address" as const, field: "postalCode" as const },
        value: "10001",
        maxUses: 1,
      },
      {
        key: { source: "address" as const, field: "city" as const },
        value: "Springfield",
        maxUses: 1,
      },
      { key: { source: "address" as const, field: "region" as const }, value: "NY", maxUses: 1 },
    ],
  };

  it("chooses the address comboboxes and types Address Line 1 from Paul's approved address (slice 4c)", () => {
    const fields = [
      combo(ADDRESS, "country"),
      { ...text(ADDRESS, "addressLine1"), kind: "suggest" as const },
      combo(ADDRESS, "postalCode"),
      combo(ADDRESS, "city"),
      combo(ADDRESS, "region2"),
    ];
    const plan = planOracleSection(fields, WITH_ADDRESS, keyFor);
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "choose", locator: "country", value: "United States" },
      { kind: "type", locator: "addressLine1", value: "1 Example Street" },
      { kind: "choose", locator: "postalCode", value: "10001" },
      { kind: "choose", locator: "city", value: "Springfield" },
      { kind: "choose", locator: "region2", value: "NY" },
    ]);
  });

  it("stops on a required county Paul gave none for, naming its box only", () => {
    expect(planOracleSection([combo(ADDRESS, "region1")], WITH_ADDRESS, keyFor)).toEqual({
      kind: "stop",
      missing: ["region1"],
      prefilled: [],
    });
  });

  it("chooses an address part only in the box of the recorded kind", () => {
    expect(planOracleSection([text(ADDRESS, "country")], WITH_ADDRESS, keyFor)).toEqual({
      kind: "stop",
      missing: ["country"],
      prefilled: [],
    });
  });

  it("chooses the phone's country code from the address country's code when the phone has none", () => {
    const plan = planOracleSection([combo(BASIC, "phoneNumber")], WITH_ADDRESS, keyFor);
    expect(plan.kind === "fill" ? plan.actions : plan).toEqual([
      { kind: "choose", locator: "phoneNumber", value: "+1 United States" },
    ]);
  });

  it("takes the phone's own leading code over the table", () => {
    const values = WITH_ADDRESS.values.map((v) =>
      v.key.source === "contact" && v.key.field === "phone"
        ? { ...v, value: "+44 20 7946 0000" }
        : v,
    );
    expect(phoneCodeRow({ ...WITH_ADDRESS, values })).toBe("+44 United States");
  });

  it("chooses no country code with no address country, or one the table doesn't know", () => {
    const other = WITH_ADDRESS.values.map((v) =>
      v.key.source === "address" && v.key.field === "country" ? { ...v, value: "Atlantis" } : v,
    );
    expect([phoneCodeRow(APPROVED), phoneCodeRow({ ...WITH_ADDRESS, values: other })]).toEqual([
      null,
      null,
    ]);
  });
});
