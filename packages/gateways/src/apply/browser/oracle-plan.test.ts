import type { LaterPageValue, ValueKey } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { OracleField } from "./oracle-collect.js";
import { type KeyForQuestion, planOracleSection } from "./oracle-plan.js";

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

  it("never gives Preferred Full Name a value: it stops before Submit until it has its own mapping", () => {
    expect(planOracleSection([text(BASIC, "namInformation15")], APPROVED, keyFor)).toEqual({
      kind: "stop",
      missing: ["namInformation15"],
      prefilled: [],
    });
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
});
