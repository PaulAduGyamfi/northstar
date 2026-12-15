import { type Db, readPackageInputs } from "@northstar/db";
import {
  CANONICAL_QUESTIONS,
  type CandidateId,
  type ContactDetails,
  type GenericFormPage,
  isSafeCompany,
  LATER_PAGE_PLAIN_FIELDS,
  LaterPageValue,
  laterValueNeedsTick,
  type MappedField,
  type PackageFile,
  valueKeyId,
} from "@northstar/domain";
import { adaptAnswer, answerFactual, narrativeKindOf, type Setting } from "@northstar/profile";
import type { BankEntry } from "./assemble.js";
import { checkFieldMap, codePicks, type MapContext } from "./generic.js";
import { bankByCanonical } from "./prepare.js";

// A later page of a general filler form (ADR-0034 item 6, NS-162): mapped by code's own reading of
// each label, as page 1 is (`codePicks`, `checkFieldMap`), but filled only from the values Paul
// approved for later pages. Plain code, no model or I/O; the worker binds it to the Apply Gateway's
// `mapLaterPage` port with the context read from storage.

export type LaterPageMap = {
  // The fields to fill, each with exactly an approved value.
  fields: MappedField[];
  // The required fields left without a value: their locators (the employer's text; the gateway
  // passes them to the handoff as field names only, never a value).
  missing: string[];
};

// Maps a later page from the approved list. `used` counts each key's fields filled on earlier
// pages (by `valueKeyId`). A field is filled only when code's own reading of its label gives a key on
// the list, its resolved value is exactly the approved one (a choice only an option equal to it,
// so a Yes/No first-word pick never counts here, item 6), the key fills no other field on this page
// and it has uses left. Every other required field is missing.
export function mapLaterPage(
  page: GenericFormPage,
  values: readonly LaterPageValue[],
  used: ReadonlyMap<string, number>,
  ctx: MapContext,
): LaterPageMap {
  const allowed = new Map(values.map((v) => [valueKeyId(v.key), v]));
  const checked = checkFieldMap(page, codePicks(page, ctx), ctx);
  const byLocator = new Map(checked.fields.map((f) => [f.locator, f]));
  const onThisPage = new Set<string>();
  const fields: MappedField[] = [];
  const missing: string[] = [];
  for (const field of page.fields) {
    const mapped = byLocator.get(field.locator);
    const id = mapped === undefined ? null : valueKeyId(mapped.key);
    const approved = id === null ? undefined : allowed.get(id);
    const fits =
      mapped !== undefined &&
      id !== null &&
      approved !== undefined &&
      // Exactly the approved value: a value resolved since approval that differs is never typed.
      mapped.value === approved.value &&
      !onThisPage.has(id) &&
      (used.get(id) ?? 0) < approved.maxUses;
    if (fits) {
      onThisPage.add(id);
      fields.push(mapped);
    } else if (field.required) {
      missing.push(field.locator);
    }
  }
  return { fields, missing };
}

// The Apply Gateway's `mapLaterPage` port on the stored records: Paul's settings, banked answers and
// the job's company, read now, with the approved package's own contact and resume. An application
// that can't be read maps nothing, so every required field is missing and the run stops for Paul.
export async function mapStoredLaterPage(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    page: GenericFormPage;
    values: readonly LaterPageValue[];
    used: ReadonlyMap<string, number>;
    contact: ContactDetails;
    resume: PackageFile;
  },
): Promise<LaterPageMap> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  if (!inputs) {
    return {
      fields: [],
      missing: input.page.fields.filter((f) => f.required).map((f) => f.locator),
    };
  }
  return mapLaterPage(input.page, input.values, input.used, {
    contact: input.contact,
    address: inputs.address,
    resume: input.resume,
    settings: inputs.settings,
    bank: bankByCanonical(inputs),
    company: inputs.companyName,
  });
}

// The Gate's own comparison of a setting's value with the one listed (case and spacing aside), as
// `checkFieldMap` uses it for page 1.
const gateNorm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// The later-page values the producer lists with no tick from Paul (NS-162 slice 2, ADR-0034 item
// 6): each plain setting he stored (`LATER_PAGE_PLAIN_FIELDS`) that page 1 didn't already use, once
// (`maxUses` 1). Its value is what code's own reading gives the field's canonical question, so a
// later page's mapper produces that very text; a rendering the Gate wouldn't accept is left out, as
// on page 1. APPLY-012 fields, keyed fields, banked answers, contact and file keys wait for Paul's
// tick (slice 3).
export function laterPageValuesFor(
  settings: readonly Setting[],
  firstPage: readonly MappedField[],
): LaterPageValue[] {
  const usedOnPage1 = new Set(firstPage.map((f) => valueKeyId(f.key)));
  const values: LaterPageValue[] = [];
  for (const field of LATER_PAGE_PLAIN_FIELDS) {
    const key = { source: "setting" as const, field, qualifier: null };
    if (usedOnPage1.has(valueKeyId(key))) continue;
    const question = CANONICAL_QUESTIONS.find((q) => q.factualField === field);
    if (question === undefined) continue;
    // A canonical wording that reads as yes/no for a field that isn't yes/no renders nothing, and
    // the field is left out: none of today's plain fields does (a canon change must keep it so).
    const found = answerFactual(question.text, settings);
    if (found.status !== "answered" || found.setting.field !== field) continue;
    if (gateNorm(found.answer) !== gateNorm(found.setting.value)) continue;
    // A stored value the package refuses (a hidden character pasted in) is left out, so one
    // setting no form asked about never stops every package.
    const value = LaterPageValue.safeParse({ key, value: found.answer, maxUses: 1 });
    if (value.success) values.push(value.data);
  }
  return values;
}

// A later-page value Paul may tick in To approve (NS-162 slice 3, ADR-0034 item 6), with the
// canonical question it answers, in words, so he sees what he would allow.
export type TickableValue = { value: LaterPageValue; question: string };

// The values that need Paul's tick, from his stored settings (APPLY-012 fields, keyed and
// eligibility settings): each rendered as code's own reading renders it for the field's canonical
// question (a keyed one with its qualifier in the slot), `maxUses` 1, leaving out keys page 1 used
// or the list already holds and any rendering the Gate or the package would refuse. Banked answers
// are offered by `tickableLaterAnswers`.
export function tickableLaterValues(
  settings: readonly Setting[],
  firstPage: readonly MappedField[],
  listed: readonly LaterPageValue[],
): TickableValue[] {
  const taken = new Set([...firstPage, ...listed].map((f) => valueKeyId(f.key)));
  const out: TickableValue[] = [];
  const seen = new Set<string>();
  for (const setting of settings) {
    const qualifier = setting.qualifier === "" ? null : setting.qualifier;
    const key = { source: "setting" as const, field: setting.field, qualifier };
    const parsedKey = LaterPageValue.shape.key.safeParse(key);
    if (!parsedKey.success || !laterValueNeedsTick(parsedKey.data)) continue;
    const id = valueKeyId(parsedKey.data);
    if (taken.has(id) || seen.has(id)) continue;
    const canonical = CANONICAL_QUESTIONS.find((q) => q.factualField === setting.field);
    if (canonical === undefined) continue;
    // The qualifier fills the question's one slot, so code finds it there as a whole word.
    const question = canonical.text.replace(/\{(country|skill|company)\}/g, setting.qualifier);
    const found = answerFactual(question, settings);
    if (found.status !== "answered" || found.setting.field !== setting.field) continue;
    if ((found.setting.qualifier === "" ? null : found.setting.qualifier) !== qualifier) continue;
    if (gateNorm(found.answer) !== gateNorm(found.setting.value)) continue;
    const value = LaterPageValue.safeParse({
      key: parsedKey.data,
      value: found.answer,
      maxUses: 1,
    });
    if (!value.success) continue;
    seen.add(id);
    out.push({ value: value.data, question });
  }
  return out;
}

// The banked answers Paul may tick for later pages (NS-162 slice 3c, ADR-0034 item 6): the newest
// approved version per narrative question, filled as a later page's mapper fills a field with no
// length limit (`adaptAnswer`: the long version when there is one, `{company}` only with a plain
// short name), `maxUses` 1, leaving out questions page 1 used or the list already holds and any
// text the package would refuse. The value is the whole text Paul's tick allows, so To approve
// shows it in full. A later field too short for it takes nothing and, if required, stops the run
// for Paul (the mapper never cuts or swaps the approved text). The question is the canon's own
// wording with the company named where the answer itself names it, else "the company".
export function tickableLaterAnswers(
  bank: ReadonlyMap<string, BankEntry>,
  company: string | null,
  firstPage: readonly MappedField[],
  listed: readonly LaterPageValue[],
): TickableValue[] {
  const taken = new Set([...firstPage, ...listed].map((f) => valueKeyId(f.key)));
  const out: TickableValue[] = [];
  for (const canonical of CANONICAL_QUESTIONS) {
    const entry = bank.get(canonical.id);
    if (entry === undefined || narrativeKindOf(canonical.id) === null) continue;
    const key = LaterPageValue.shape.key.safeParse({ source: "answer", code: canonical.id });
    if (!key.success || taken.has(valueKeyId(key.data))) continue;
    const adapted = adaptAnswer(entry, { company, maxLength: null });
    if (adapted.status !== "ok") continue;
    const value = LaterPageValue.safeParse({ key: key.data, value: adapted.text, maxUses: 1 });
    if (!value.success) continue;
    // The slot reads as the company's own name only when it is plain short text (`isSafeCompany`,
    // the rule a banked answer's own slot is filled by): a posting's name is the employer's text.
    const named = company?.trim() ?? "";
    const shown = named !== "" && isSafeCompany(named) ? named : "the company";
    const question = canonical.text.replace(/\{company\}/g, shown);
    out.push({ value: value.data, question });
  }
  return out;
}
