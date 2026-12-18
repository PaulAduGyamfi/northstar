import type { LaterPageValue, ValueKey } from "@northstar/domain";
import type { OracleField } from "./oracle-collect.js";
import { ORACLE_PHONE_LOCATOR } from "./oracle-collect.js";

// What to type into one Oracle Recruiting Cloud section (NS-391 slice 3c), as plain code over
// the reader's checked fields (`checkOracleView`). Paul approved the values, not the page: the
// form can't be read before the emailed code signs him in, so each field takes a value only by a
// rule written here or by the employer question's canon match, and every value is one the
// approved package holds (`laterPageValues`), within its `maxUses`. A required field nothing
// fills stops the run before Submit (Paul's decision 1). An optional one is left empty; one the
// site already filled (a returning applicant's answers, kept by Oracle) stops the run too, since
// Paul never approved it.

// The recorded fixed fields (`specs/NS-391/recorded-oracle.md`) and the contact detail each takes.
// Never Paul's full name from the values: they don't hold it (slice 4a's review). The boxes that
// take it, the e-signature's and "Preferred Full Name", take the package's own signature.
const FIXED: Readonly<Record<string, ValueKey>> = {
  firstName: { source: "contact", field: "firstName" },
  lastName: { source: "contact", field: "lastName" },
  [ORACLE_PHONE_LOCATOR]: { source: "contact", field: "phone" },
};

// The address block's recorded boxes (slice 4c) and the part of Paul's stored address each takes.
// Address Line 1 is typed (its suggestions come from another host and are left alone), Line 2 is a
// plain box, and the rest are comboboxes chosen in. Line 3 and Tax District take nothing.
const ADDRESS_BLOCK = "personal-information-address-v2";
const ADDRESS: Readonly<Record<string, { key: ValueKey; kind: "suggest" | "text" | "combobox" }>> =
  {
    country: { key: { source: "address", field: "country" }, kind: "combobox" },
    addressLine1: { key: { source: "address", field: "addressLine1" }, kind: "suggest" },
    addressLine2: { key: { source: "address", field: "addressLine2" }, kind: "text" },
    postalCode: { key: { source: "address", field: "postalCode" }, kind: "combobox" },
    city: { key: { source: "address", field: "city" }, kind: "combobox" },
    region2: { key: { source: "address", field: "region" }, kind: "combobox" },
    region1: { key: { source: "address", field: "county" }, kind: "combobox" },
  };

// "Preferred Full Name" (slice 4c): the recorded required box takes Paul's name, from the
// package's own signature (the Gate makes it from his stored first and last name), never a value
// in the list, which never holds his full name. Only that recorded box, by its whole label.
const PREFERRED_NAME_LOCATOR = "namInformation15";

// The phone's country-code combobox (slice 4c, the recording's `phoneNumber`). Its rows read
// "+<code> <country>", so the value is built from two approved values: the code from Paul's stored
// phone when it starts with "+<digits>", else from his address country through this fixed table
// (no guess past it), and the country from his address. Either missing, it takes nothing.
const PHONE_CODE_LOCATOR = "phoneNumber";
const COUNTRY_CODES: Readonly<Record<string, string>> = { "United States": "+1" };

// The approved value for a key, read without using it up: the code row only names what the phone
// and address values already hold.
function approvedValue(approved: OracleApproved, key: ValueKey): string | null {
  return approved.values.find((v) => sameKey(v.key, key))?.value ?? null;
}

// "+1 United States" from the approved phone and address country, or null.
export function phoneCodeRow(approved: OracleApproved): string | null {
  const country = approvedValue(approved, { source: "address", field: "country" });
  if (country === null) return null;
  const phone = approvedValue(approved, { source: "contact", field: "phone" });
  const leading = phone?.trim().match(/^\+([0-9]{1,4})(?=[\s(.-]|$)/)?.[1];
  const code = leading !== undefined ? `+${leading}` : COUNTRY_CODES[country];
  return code === undefined ? null : `${code} ${country}`;
}
const PREFERRED_NAME_LABEL = "preferred full name";

// The e-signature block's name box takes only the package's signature (Paul's decision 4).
const SIGNATURE_BLOCK = "apply-flow-e-signature";
const CONTACT_BLOCK = "personal-information-basic";
const SIGNATURE_LOCATOR = "fullName";
// The employer's Yes/No questions (decision 3): answered only through the canon.
const QUESTION_BLOCK = "disqualification-questions";

// One thing to do on the page, in the page's order. `choose` (slice 4c) is a `cx-select`
// combobox: the value typed to filter its list, then the one row whose shown words are exactly the
// value picked (`oracleChooseRow`), never a guess.
export type OracleAction =
  | { kind: "type"; locator: string; value: string }
  | { kind: "choose"; locator: string; value: string }
  | { kind: "answer"; locator: string; option: "Yes" | "No" };

export type OraclePlan =
  | { kind: "fill"; actions: OracleAction[]; uses: ReadonlyMap<number, number> }
  // The required fields nothing approved fills, by locator only (never a value or label), so the
  // handoff can say how many questions wait for Paul.
  // `prefilled`: optional fields the site already answered that the plan doesn't fill.
  | { kind: "stop"; missing: string[]; prefilled: string[] };

export type OracleApproved = {
  values: readonly LaterPageValue[];
  // Paul's first and last name joined, or null when the package signs nothing.
  signature: string | null;
};

// The canonical setting a question's words ask for, decided by code only (the worker binds the
// pipeline's own factual-question rule: negated, disguised or reworded questions answer null).
export type KeyForQuestion = (label: string) => ValueKey | null;

// Two keys are the same key when every part is equal; the approved list holds each key once.
function sameKey(a: ValueKey, b: ValueKey): boolean {
  if (a.source !== b.source) return false;
  switch (a.source) {
    case "contact":
      return b.source === "contact" && a.field === b.field;
    case "setting":
      return b.source === "setting" && a.field === b.field && a.qualifier === b.qualifier;
    case "answer":
      return b.source === "answer" && a.code === b.code;
    case "file":
      return b.source === "file" && a.file === b.file;
    case "address":
      return b.source === "address" && a.field === b.field;
    case "education":
      return b.source === "education" && a.field === b.field;
    case "this_application":
      return true;
  }
}

// Plans one section. `used` counts each approved value's earlier uses in this run (by its index
// in `values`); the plan answers the counts after this section, for the next one.
export function planOracleSection(
  fields: readonly OracleField[],
  approved: OracleApproved,
  keyForQuestion: KeyForQuestion,
  used: ReadonlyMap<number, number> = new Map(),
): OraclePlan {
  const uses = new Map(used);
  const actions: OracleAction[] = [];
  const missing: string[] = [];
  const prefilled: string[] = [];

  // The approved value for a key with uses left, by its index; nothing is counted until the
  // field is actually filled.
  const find = (key: ValueKey): Found | null => {
    const index = approved.values.findIndex((v) => sameKey(v.key, key));
    const entry = approved.values[index];
    if (entry === undefined || (uses.get(index) ?? 0) >= entry.maxUses) return null;
    return { index, value: entry.value };
  };

  for (const field of fields) {
    const planned = actionFor(field, approved, keyForQuestion, find);
    if (planned === null) {
      if (field.required) missing.push(field.locator);
      else if (field.filled) prefilled.push(field.locator);
      continue;
    }
    actions.push(planned.action);
    if (planned.index !== null) uses.set(planned.index, (uses.get(planned.index) ?? 0) + 1);
  }
  return missing.length > 0 || prefilled.length > 0
    ? { kind: "stop", missing, prefilled }
    : { kind: "fill", actions, uses };
}

type Found = { index: number; value: string };
type Planned = { action: OracleAction; index: number | null };

function actionFor(
  field: OracleField,
  approved: OracleApproved,
  keyForQuestion: KeyForQuestion,
  find: (key: ValueKey) => Found | null,
): Planned | null {
  if (field.block === SIGNATURE_BLOCK) {
    if (field.locator !== SIGNATURE_LOCATOR || field.kind !== "text") return null;
    const action = typed(field, approved.signature);
    return action === null ? null : { action, index: null };
  }
  if (field.block === QUESTION_BLOCK) {
    if (field.kind !== "yes_no" || field.label === null) return null;
    const key = keyForQuestion(field.label);
    if (key === null || key.source !== "setting") return null;
    const found = find(key);
    const value = found?.value;
    // Only an exact Yes or No, and only one the page itself offers.
    if (found === null || (value !== "Yes" && value !== "No") || !field.options.includes(value))
      return null;
    return {
      action: { kind: "answer", locator: field.locator, option: value },
      index: found.index,
    };
  }
  if (field.block === ADDRESS_BLOCK) {
    const box = ADDRESS[field.locator];
    if (box === undefined || field.kind !== box.kind) return null;
    const found = find(box.key);
    if (found === null || found.value === "") return null;
    if (box.kind === "combobox") {
      return {
        action: { kind: "choose", locator: field.locator, value: found.value },
        index: found.index,
      };
    }
    const action = typed(field, found.value);
    return action === null ? null : { action, index: found.index };
  }
  if (field.block === CONTACT_BLOCK && field.locator === PHONE_CODE_LOCATOR) {
    if (field.kind !== "combobox") return null;
    const row = phoneCodeRow(approved);
    return row === null
      ? null
      : { action: { kind: "choose", locator: field.locator, value: row }, index: null };
  }
  if (field.block === CONTACT_BLOCK && field.locator === PREFERRED_NAME_LOCATOR) {
    const label = (field.label ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (field.kind !== "text" || label !== PREFERRED_NAME_LABEL) return null;
    const action = typed(field, approved.signature);
    return action === null ? null : { action, index: null };
  }
  // The contact boxes only where the recording has them: a later block's own `firstName` is
  // another question.
  const key = field.block === CONTACT_BLOCK ? FIXED[field.locator] : undefined;
  if (key === undefined || field.kind !== "text") return null;
  const found = find(key);
  const action = typed(field, found?.value ?? null);
  return action === null || found === null ? null : { action, index: found.index };
}

// A text box takes the whole value or nothing: a value longer than the box allows is never cut.
function typed(field: OracleField, value: string | null): OracleAction | null {
  if (value === null || value === "") return null;
  if (field.maxLength !== null && value.length > field.maxLength) return null;
  return { kind: "type", locator: field.locator, value };
}
