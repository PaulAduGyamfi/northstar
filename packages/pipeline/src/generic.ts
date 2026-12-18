import {
  ashbyCityPickerValue,
  askedAs,
  asksLatestSchool,
  CANONICAL_QUESTIONS,
  type ContactDetails,
  contactFieldOf,
  contactValue,
  err,
  FACTUAL_FIELDS,
  type FactualField,
  type GenericApplicationPackage,
  type GenericField,
  type GenericFormPage,
  genericChoiceAnswerId,
  genericPackageSha256,
  genericSelectionId,
  type InvalidGenericPackage,
  isApplicationShaped,
  isCoverLetterLabel,
  isDisguisedLabel,
  isLookupBox,
  isNegatedQuestion,
  isResumeLabel,
  isSingleChoiceKind,
  knownWording,
  LOOKUP_KEY,
  MAX_GENERIC_OPTIONS,
  type MappedField,
  namesCoverLetter,
  officeAttendance,
  ok,
  type PackageAccount,
  type PackageFile,
  type PostalAddress,
  parseGenericPackage,
  postalAddressFieldOf,
  postalAddressOption,
  type Result,
  schoolOption,
  selectionIndexes,
  takesOwnChoice,
  takesSeveralChoices,
  type ValueKey,
  yesNoOption,
} from "@northstar/domain";
import {
  adaptAnswer,
  answerFactual,
  matchQuestion,
  narrativeKindOf,
  QUALIFIED_FIELDS,
  type Setting,
} from "@northstar/profile";
import {
  type BankEntry,
  type DraftableQuestion,
  fieldAnswerId,
  genericWording,
} from "./assemble.js";

// The general form filler's map and package (NS-316 slice 8a, ADR-0034 items 3 and 4), as plain
// code with no model or I/O. A page the generic reader read (its labels and options are the
// employer's untrusted text) is mapped field by field to a value key, and every pick is checked by
// `checkFieldMap`: code matches the label itself, so a pick (today code's own, later the form-map
// route's) stands only where code agrees. Values come only from what Paul stored or approved, never
// from the page. Every value is `new` at the Gate (requestGenericPackageApproval), so Paul reads
// each one before anything is typed.

// One pick for one field: the value key, or null for none. A choice's option is code's to find, so
// a pick never names one (the route's index, when it exists, is checked against code's own).
export type FieldPick = { locator: string; key: ValueKey | null };

// What a pick may resolve to: only the candidate's own stored records (ADR-0034 item 3's menu).
export type MapContext = {
  // Paul's contact as the package sends it (the application's tagged address, NS-248).
  contact: ContactDetails;
  address?: PostalAddress | null;
  // The tailored PDF the package uploads; its name is the file field's value.
  resume: PackageFile;
  // Paul's current cover letter, else the one drafted for this application (NS-390): the PDF a
  // required cover letter upload takes. Absent or null when there is none.
  coverLetter?: PackageFile | null;
  // The newest school in Paul's profile (NS-497); absent or null when it doesn't name one.
  school?: string | null;
  settings: readonly Setting[];
  // The newest banked answer per canonical question.
  bank: ReadonlyMap<string, BankEntry>;
  // The job's company, for a banked answer's {company} slot.
  company: string | null;
  // This application's approved answers to its own unmatched questions (NS-374 item 10), by the
  // field's locator, with the question each was approved for.
  fieldAnswers?: ReadonlyMap<string, { question: string; text: string; canonicalId?: string }>;
};

// Why a field has no value. The locator is the employer's own text, kept for the caller to match
// fields up: never put it, or a label, in a span, event, log or error (only the codes and counts).
export type UnmappedReason =
  | "no_pick"
  | "no_label"
  | "label_refused"
  | "kind_mismatch"
  | "not_matched"
  | "no_value"
  | "no_option"
  | "too_long";
export type Unmapped = { locator: string; required: boolean; reason: UnmappedReason };
export type CheckedMap = { fields: MappedField[]; unmapped: Unmapped[] };

// The reasons a page goes back to Paul, as the job pipeline's `package.needs_human` codes (agreed
// with the progress words, NS-318): a required file other than the resume, a required cover letter,
// a required phone with none stored, and any other required field with no checked value.
export const GENERIC_NEEDS_CODES = [
  "file_upload",
  "cover_letter",
  "no_phone",
  "unmapped_required",
  // A form that takes neither the resume nor Paul's name and email: a newsletter box or a search,
  // never an application (isApplicationShaped). The same code as a page with no form.
  "not_a_form",
] as const;
export type GenericNeedsCode = (typeof GENERIC_NEEDS_CODES)[number];
export type GenericNeedsHuman = {
  kind: "NeedsHuman";
  reasons: Partial<Record<GenericNeedsCode, number>>;
};

// Which contact detail a label names (`contactFieldOf`) lives in packages/domain (NS-407), so the
// Gate reads a contact box's label by the same rule.

// Which file an upload asks for (`isResumeLabel`, `isCoverLetterLabel`) lives in packages/domain
// (NS-390), so the Gate reads a file box's label by the same rule.

const CHOICE_KINDS: ReadonlySet<string> = new Set([
  "select",
  "radio_group",
  "checkbox_group",
  "combobox",
]);
const isChoice = (field: GenericField) => CHOICE_KINDS.has(field.kind);
const isFreeText = (field: GenericField) => field.kind === "text" || field.kind === "textarea";

// An option against a value (ADR-0034 item 4): NFKC, whitespace collapsed, case folded, and equal.
// Containment never counts ("No, I am authorized…" is not "No"); a choice that starts with a
// factual Yes or No is the caller's, through yesNoOption (ADR-0047).
const optionText = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
// The Gate's own comparison of a setting with a value (requestGenericPackageApproval's `norm`):
// a value it would refuse is never offered.
const gateNorm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// The one option equal to the value, by index, or null. An option with hidden or lookalike
// characters, or one that reads as a negation (other than the plain answer "No"), is never picked,
// and two equal options stop.
function optionFor(field: GenericField, value: string): number | null {
  const want = optionText(value);
  const hits: number[] = [];
  field.options.forEach((option, i) => {
    if (optionText(option) !== want) return;
    // And equal as the Gate compares a setting with a value (no NFKC there): a full-width "Ｙｅｓ"
    // would pass here and be refused at filing, so a page could break the run instead of reaching
    // Paul.
    if (gateNorm(option) !== gateNorm(value)) return;
    if (isDisguisedLabel(option)) return;
    if (isNegatedQuestion(option) && optionText(option) !== "no") return;
    hits.push(i);
  });
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

// The options Paul himself may pick, by text, with their places: each once in the list and hiding
// nothing. One that reads "I do not consent" is his to pick (NS-497): the "not" above only stops
// code reading an answer into it. One pass, since a dropdown may hold 5,000 choices.
function ownOptions(field: GenericField): Map<string, number> {
  const texts = field.options.map(optionText);
  const count = new Map<string, number>();
  for (const text of texts) count.set(text, (count.get(text) ?? 0) + 1);
  return new Map(
    field.options.flatMap((option, i) =>
      count.get(texts[i] ?? "") === 1 && !isDisguisedLabel(option) ? [[option, i] as const] : [],
    ),
  );
}

// What the application page offers him. For a question with a "not", a short list goes whole or not
// at all: a consent question must never reach him with its "no" missing. Any other question, or a
// longer dropdown he looks his entry up in, goes without the choices that can't be offered.
function offeredOptions(field: GenericField, negated: boolean): string[] {
  const usable = ownOptions(field);
  const offered = field.options.filter(
    (option) =>
      usable.has(option) &&
      option.trim() === option &&
      option.length <= (field.maxLength ?? 5000) &&
      !/\p{Cc}/u.test(option),
  );
  return negated &&
    offered.length < field.options.length &&
    field.options.length <= MAX_GENERIC_OPTIONS
    ? []
    : offered;
}

// `knownWording` moved to packages/domain (NS-407), so the Gate holds a label to the same words.
export { knownWording };

export const isFactualField = (field: string): field is FactualField =>
  (FACTUAL_FIELDS as readonly string[]).includes(field);

type Resolved = { ok: true; value: string } | { ok: false; reason: UnmappedReason };

// The value a key gives this field, if code's own reading of the label agrees with the key.
function resolve(field: GenericField, label: string, key: ValueKey, ctx: MapContext): Resolved {
  switch (key.source) {
    case "contact": {
      // A contact detail goes only into a text field whose whole label names it.
      if (field.kind !== "text") return { ok: false, reason: "kind_mismatch" };
      if (contactFieldOf(label) !== key.field) return { ok: false, reason: "not_matched" };
      const value = contactValue(ctx.contact, key.field);
      return value === null ? { ok: false, reason: "no_value" } : { ok: true, value };
    }
    case "file": {
      if (field.kind !== "file") return { ok: false, reason: "kind_mismatch" };
      if (key.file === "cover_letter") {
        // The stored letter, only into a required upload whose label is a cover letter's (NS-390):
        // an optional one stays empty, as on a Greenhouse form (slice 2b-2).
        if (!field.required || !isCoverLetterLabel(label))
          return { ok: false, reason: "not_matched" };
        const letter = ctx.coverLetter ?? null;
        return letter === null
          ? { ok: false, reason: "no_value" }
          : { ok: true, value: letter.fileName };
      }
      // Only the approved tailored PDF, only into a file field whose label is the resume's.
      if (!isResumeLabel(label)) return { ok: false, reason: "not_matched" };
      return { ok: true, value: ctx.resume.fileName };
    }
    case "address": {
      if (field.kind !== "text" && !isChoice(field)) return { ok: false, reason: "kind_mismatch" };
      if (postalAddressFieldOf(label) !== key.field) return { ok: false, reason: "not_matched" };
      const value = ctx.address?.[key.field] ?? null;
      return value === null ? { ok: false, reason: "no_value" } : { ok: true, value };
    }
    case "education": {
      // Paul's newest school, only for the school question itself (NS-497).
      if (field.kind !== "text" && !isSingleChoiceKind(field.kind))
        return { ok: false, reason: "kind_mismatch" };
      if (!asksLatestSchool(label)) return { ok: false, reason: "not_matched" };
      const school = ctx.school ?? null;
      return school === null ? { ok: false, reason: "no_value" } : { ok: true, value: school };
    }
    case "setting": {
      if (!isFreeText(field) && !isChoice(field)) return { ok: false, reason: "kind_mismatch" };
      // Code answers the label from the settings itself; the pick stands only if that answer used
      // exactly the setting the key names (ADR-0034 item 4).
      if (
        key.field === "work_arrangement" &&
        key.qualifier === null &&
        officeAttendance(label, field.kind, field.options, ctx.settings)
      )
        return { ok: true, value: "Yes" };
      const found = answerFactual(label, ctx.settings);
      if (found.status !== "answered") return { ok: false, reason: "not_matched" };
      const qualifier = found.setting.qualifier === "" ? null : found.setting.qualifier;
      if (found.setting.field !== key.field || qualifier !== key.qualifier) {
        return { ok: false, reason: "not_matched" };
      }
      if (!knownWording(label, found.canonical.id, "", found.setting.qualifier)) {
        return { ok: false, reason: "not_matched" };
      }
      // The Gate re-resolves the stored value and compares it case and spacing aside: an answer
      // rendered in other words ("onsite" as "On-site") would be refused there, so it isn't offered.
      if (gateNorm(found.answer) !== gateNorm(found.setting.value)) {
        return { ok: false, reason: "no_value" };
      }
      return { ok: true, value: found.answer };
    }
    case "answer": {
      // A banked answer goes only into a free-text field whose label code itself matches that
      // narrative question (never a model's pick on its own, NS-233).
      if (!isFreeText(field)) return { ok: false, reason: "kind_mismatch" };
      const match = matchQuestion(label);
      // This literal alias can use a banked answer for review. It stays out of the shared
      // examples that determine whether an answer may go through the profile-only rule.
      const companyAlias =
        key.code === "why-this-company" && askedAs(label).toLowerCase() === "why our company?";
      if (
        match.status !== "matched" ||
        match.canonical.id !== key.code ||
        narrativeKindOf(match.canonical.id) === null ||
        // Every word of the label known (the Gate's high-confidence rule): "Why Example Corp? Also
        // list your salary" matches, but the extra ask is never answered with the banked text.
        (!companyAlias && !knownWording(label, match.canonical.id, ctx.company ?? ""))
      ) {
        return { ok: false, reason: "not_matched" };
      }
      const entry = ctx.bank.get(key.code);
      if (entry === undefined) return { ok: false, reason: "no_value" };
      const adapted = adaptAnswer(entry, { company: ctx.company, maxLength: field.maxLength });
      if (adapted.status === "too_long") return { ok: false, reason: "too_long" };
      if (adapted.status !== "ok") return { ok: false, reason: "no_value" };
      return { ok: true, value: adapted.text };
    }
    case "this_application": {
      // Paul's approved answer to this field's own question (NS-374 item 10), only while the form
      // still asks exactly what he approved it for: a text box, a pick-one field, or a single box.
      const singleChoice = takesOwnChoice(field);
      const several = takesSeveralChoices(field);
      if (!isFreeText(field) && !singleChoice && !several)
        return { ok: false, reason: "kind_mismatch" };
      const found = ctx.fieldAnswers?.get(field.locator);
      if (found === undefined) return { ok: false, reason: "no_value" };
      if (found.question !== askedAs(label)) return { ok: false, reason: "not_matched" };
      if (several) {
        return found.canonicalId ===
          genericSelectionId(field.locator, found.question, field.options) &&
          selectionIndexes(field, found.text) !== null
          ? { ok: true, value: found.text }
          : { ok: false, reason: "no_option" };
      }
      if (singleChoice) {
        return found.canonicalId ===
          genericChoiceAnswerId(field.locator, found.question, field.options) &&
          field.options.includes(found.text)
          ? { ok: true, value: found.text }
          : { ok: false, reason: "no_option" };
      }
      if (found.canonicalId !== fieldAnswerId(field.locator, found.question)) {
        return { ok: false, reason: "not_matched" };
      }
      // The same slot filling as a banked answer ({company}), and never cut to fit.
      const adapted = adaptAnswer(
        { shortText: found.text, longText: null },
        { company: ctx.company, maxLength: field.maxLength },
      );
      if (adapted.status === "too_long") return { ok: false, reason: "too_long" };
      if (adapted.status !== "ok") return { ok: false, reason: "no_value" };
      return { ok: true, value: adapted.text };
    }
  }
}

// Checks every pick against its page (ADR-0034 item 4) and resolves its value from the context.
// A pick code doesn't agree with, a label that is negated or disguised, a value the field can't
// take, and a field with no pick all come back unmapped. A pick for a locator not on the page, or
// a second pick for one, is ignored: the page is the list of fields.
export function checkFieldMap(
  page: Pick<GenericFormPage, "fields"> & Partial<Pick<GenericFormPage, "actionHost">>,
  picks: readonly FieldPick[],
  ctx: MapContext,
): CheckedMap {
  const byLocator = new Map<string, ValueKey | null>();
  for (const pick of picks) {
    if (!byLocator.has(pick.locator)) byLocator.set(pick.locator, pick.key);
  }
  const fields: MappedField[] = [];
  const unmapped: Unmapped[] = [];
  for (const field of page.fields) {
    const miss = (reason: UnmappedReason) =>
      unmapped.push({ locator: field.locator, required: field.required, reason });
    const key = byLocator.get(field.locator) ?? null;
    if (key === null) {
      miss("no_pick");
      continue;
    }
    if (field.label === null) {
      miss("no_label");
      continue;
    }
    // "Do you NOT need sponsorship?", or a label hiding a "not" (ADR-0034 item 4): never filled
    // from a stored answer. Two keys read the whole question instead (NS-497): Paul's own answer
    // to these very words, and his school, whose question is matched word for word.
    const readsWhole = key.source === "this_application" || key.source === "education";
    if ((!readsWhole && isNegatedQuestion(field.label)) || isDisguisedLabel(field.label)) {
      miss("label_refused");
      continue;
    }
    const resolved = resolve(field, field.label, key, ctx);
    if (!resolved.ok) {
      miss(resolved.reason);
      continue;
    }
    let value =
      key.source === "setting" && key.field === "current_location"
        ? ashbyCityPickerValue(page.actionHost, field, resolved.value)
        : resolved.value;
    let optionIndex: number | null = null;
    let optionIndexes: number[] | null = null;
    if (isLookupBox(field)) {
      // A lookup box (NS-401) has no options to pick: it takes only Paul's stored location, as
      // text, which the driver types and matches against the site's own suggestions.
      if (key.source !== "setting" || key.field !== LOOKUP_KEY.field || key.qualifier !== null) {
        miss("kind_mismatch");
        continue;
      }
    } else if (isChoice(field) && key.source === "address") {
      optionIndex = postalAddressOption(key.field, value, field.kind, field.options);
      if (optionIndex === null) {
        miss("no_option");
        continue;
      }
      value = field.options[optionIndex] ?? value;
    } else if (isChoice(field) && key.source === "education") {
      optionIndex = schoolOption(value, field.kind, field.options);
      if (optionIndex === null) {
        miss("no_option");
        continue;
      }
      value = field.options[optionIndex] ?? value;
    } else if (key.source === "this_application" && takesSeveralChoices(field)) {
      optionIndexes = selectionIndexes(field, value);
      if (optionIndexes === null) {
        miss("no_option");
        continue;
      }
    } else if (isChoice(field) && key.source === "this_application") {
      optionIndex = ownOptions(field).get(value) ?? null;
      if (optionIndex === null) {
        miss("no_option");
        continue;
      }
    } else if (isChoice(field)) {
      // An equal option first; else, for a factual Yes or No only, the one option starting with
      // that word (ADR-0047), by the rule the Gate checks it with.
      optionIndex =
        optionFor(field, value) ??
        (key.source === "setting" ? yesNoOption(value, field.options) : null);
      if (optionIndex === null) {
        miss("no_option");
        continue;
      }
      // The option's own text: the driver picks it by place, and Paul sees what the page shows.
      value = field.options[optionIndex] ?? value;
    }
    // Never cut (ANS-003): a value longer than the field allows stops.
    if (field.maxLength !== null && value.length > field.maxLength) {
      miss("too_long");
      continue;
    }
    fields.push({
      locator: field.locator,
      key,
      optionIndex,
      ...(optionIndexes === null ? {} : { optionIndexes }),
      value,
    });
  }
  return { fields, unmapped };
}

// Code's own picks for a page: each field's label read by code alone, with no model. A contact
// label, the resume, a factual question Paul's settings answer, or a narrative question with a
// banked answer; anything else is no pick. The result still goes through checkFieldMap.
export function codePicks(page: Pick<GenericFormPage, "fields">, ctx: MapContext): FieldPick[] {
  return page.fields.map((field) => ({ locator: field.locator, key: codeKey(field, ctx) }));
}

function codeKey(field: GenericField, ctx: MapContext): ValueKey | null {
  const label = field.label;
  if (label === null) return null;
  if (field.kind === "file") {
    if (isResumeLabel(label)) return { source: "file", file: "resume" };
    // A required cover letter upload takes the stored letter when there is one (NS-390).
    const hasLetter = (ctx.coverLetter ?? null) !== null;
    return field.required && hasLetter && isCoverLetterLabel(label)
      ? { source: "file", file: "cover_letter" }
      : null;
  }
  // Paul's approved answer to this very question for this application (NS-374 item 10) comes
  // first: it was drafted or typed because code's own reading gave the field no value (a label
  // that matches a question but adds its own ask), so that reading must not shadow it.
  const own = ctx.fieldAnswers?.get(field.locator);
  if (
    (isFreeText(field) || takesOwnChoice(field) || takesSeveralChoices(field)) &&
    own !== undefined &&
    own.question === askedAs(label)
  ) {
    return { source: "this_application" };
  }
  const contact = contactFieldOf(label);
  if (contact !== null) return { source: "contact", field: contact };
  const address = postalAddressFieldOf(label);
  if (
    address !== null &&
    (field.kind === "text" || (isChoice(field) && (address === "country" || address === "region")))
  )
    return { source: "address", field: address };
  // With no school stored, the question stays Paul's as before.
  if (
    (ctx.school ?? null) !== null &&
    (field.kind === "text" || isSingleChoiceKind(field.kind)) &&
    asksLatestSchool(label)
  )
    return { source: "education", field: "school" };
  if (officeAttendance(label, field.kind, field.options, ctx.settings))
    return { source: "setting", field: "work_arrangement", qualifier: null };
  const factual = answerFactual(label, ctx.settings);
  if (factual.status === "answered" && isFactualField(factual.setting.field)) {
    const field = factual.setting.field;
    // An unkeyed field's stored qualifier is empty; the key says null.
    const qualifier = QUALIFIED_FIELDS.has(field) ? factual.setting.qualifier : null;
    return { source: "setting", field, qualifier };
  }
  const match = matchQuestion(label);
  if (match.status === "matched" && narrativeKindOf(match.canonical.id) !== null) {
    const code = CANONICAL_QUESTIONS.find((q) => q.id === match.canonical.id)?.id;
    if (code !== undefined) return { source: "answer", code };
  }
  return null;
}

// The saved answers a generic page's required questions wait on (NS-463): for each required field
// code's map leaves unmapped, the canonical question's setting key once, when `answerFactual` says
// the answer is missing (`no_setting`), lacks the country, skill or company the question names
// (`no_qualifier`) or doesn't fit the field (`form_mismatch`). Keys and reasons only, never a
// label, value or qualifier. A negated or disguised label is never asked about.
export type GenericMissingReason = "no_setting" | "no_qualifier" | "form_mismatch";
export function genericMissingSettings(
  page: Pick<GenericFormPage, "fields">,
  ctx: MapContext,
): { field: string; reason: GenericMissingReason }[] {
  const picks = codePicks(page, ctx).map((p) => ({ locator: p.locator, key: p.key }));
  const checked = checkFieldMap(page, picks, ctx);
  const fields = new Map(page.fields.map((f) => [f.locator, f]));
  const out = new Map<string, GenericMissingReason>();
  for (const miss of checked.unmapped) {
    const label = fields.get(miss.locator)?.label ?? null;
    if (!miss.required || label === null) continue;
    if (isNegatedQuestion(label) || isDisguisedLabel(label)) continue;
    const answer = answerFactual(label, ctx.settings);
    if (answer.status !== "unanswered" || answer.canonical === null) continue;
    if (answer.reason === "not_factual") continue;
    const field = CANONICAL_QUESTIONS.find((q) => q.id === answer.canonical?.id)?.factualField;
    if (field === undefined || field === null || out.has(field)) continue;
    out.set(field, answer.reason);
  }
  return [...out].map(([field, reason]) => ({ field, reason }));
}

// The required free-text questions of a generic page a drafter may draft for (NS-374 item 10),
// as `draftableQuestions` gives them for a Greenhouse form. A narrative question with no banked
// answer is asked in the canonical wording, its answer banked for reuse; any other question code
// can't answer is asked in the employer's own words, for this application only, after them. A
// Only the manual view offers unresolved single-choice fields and identifies other required fields
// it cannot edit. No choice question reaches the drafter, and no question with a "not" in it
// (NS-497): Paul reads the employer's own words and answers those himself, for this job only.
export function genericDraftable(
  page: Pick<GenericFormPage, "fields">,
  ctx: MapContext,
  manual = false,
): DraftableQuestion[] {
  const picks = new Map(codePicks(page, ctx).map((p) => [p.locator, p.key]));
  const checked = checkFieldMap(
    page,
    [...picks].map(([locator, key]) => ({ locator, key })),
    ctx,
  );
  const fields = new Map(page.fields.map((f) => [f.locator, f]));
  const banked: DraftableQuestion[] = [];
  const own: DraftableQuestion[] = [];
  for (const miss of checked.unmapped) {
    const field = fields.get(miss.locator);
    const label = field?.label ?? null;
    if (!miss.required || field === undefined || label === null || field.locator.length > 200)
      continue;
    if (isDisguisedLabel(label)) continue;
    const negated = isNegatedQuestion(label);
    if (negated && !manual) continue;
    const several = manual && takesSeveralChoices(field);
    const choice = several || (manual && takesOwnChoice(field));
    if (!choice && !isFreeText(field)) continue;
    const options = several
      ? [...field.options]
      : choice
        ? offeredOptions(field, negated)
        : undefined;
    if (options?.length === 0) continue;
    const key = picks.get(miss.locator) ?? null;
    if (!negated && key?.source === "answer" && miss.reason === "no_value") {
      const match = matchQuestion(label);
      const canonical = CANONICAL_QUESTIONS.find((q) => q.id === key.code);
      if (match.status !== "matched" || canonical === undefined) continue;
      banked.push({
        fieldName: field.locator,
        canonicalId: key.code,
        confidence: match.confidence,
        question: genericWording(canonical.text),
        sourceQuestion: askedAs(label),
        maxLength: field.maxLength,
      });
      continue;
    }
    // Code found nothing for it, or a banked answer it can't take (its other words): the
    // employer's own question. A value that is there but doesn't fit is Paul's to shorten.
    if (
      !choice &&
      !negated &&
      miss.reason !== "no_pick" &&
      miss.reason !== "not_matched" &&
      !(manual && key?.source === "setting" && miss.reason === "no_value")
    )
      continue;
    const question = askedAs(label);
    if (question.length === 0 || /\p{Cc}/u.test(question)) continue;
    own.push({
      fieldName: field.locator,
      canonicalId:
        options === undefined
          ? fieldAnswerId(field.locator, question)
          : several
            ? genericSelectionId(field.locator, question, field.options)
            : genericChoiceAnswerId(field.locator, question, field.options),
      confidence: 0,
      question,
      maxLength: field.maxLength,
      thisApplication: true,
      ...(options === undefined ? {} : { options }),
      ...(several ? { multiple: true as const } : {}),
    });
  }
  const answers = [...banked, ...own];
  if (!manual) return answers;
  const offered = new Set(answers.map((answer) => answer.fieldName));
  for (const miss of checked.unmapped) {
    if (!miss.required || offered.has(miss.locator)) continue;
    const field = fields.get(miss.locator);
    // Uploads have their own editor on the application page.
    if (field?.kind === "file") continue;
    const question = askedAs(field?.label ?? "") || "Unlabelled required field";
    answers.push({
      fieldName: miss.locator,
      question,
      canonicalId: fieldAnswerId(miss.locator, question),
      confidence: 0,
      maxLength: field?.maxLength ?? null,
      thisApplication: true,
      unavailableReason: miss.reason,
    });
  }
  return answers;
}

// The needs-you codes for a checked map's required fields with no value, with counts.
export function needsCodes(page: GenericFormPage, checked: CheckedMap, ctx: MapContext) {
  const fieldsByLocator = new Map(page.fields.map((f) => [f.locator, f]));
  const reasons: Partial<Record<GenericNeedsCode, number>> = {};
  const add = (code: GenericNeedsCode) => {
    reasons[code] = (reasons[code] ?? 0) + 1;
  };
  for (const miss of checked.unmapped) {
    if (!miss.required) continue;
    const field = fieldsByLocator.get(miss.locator);
    const label = field?.label ?? "";
    // A cover letter with nothing to fill it: a text box (no letter is ever pasted), or an upload
    // with no stored letter. Paul writes or adds one.
    if (namesCoverLetter(label)) {
      add("cover_letter");
    } else if (field?.kind === "file") {
      add("file_upload");
    } else if (contactFieldOf(label) === "phone" && ctx.contact.phone === null) {
      add("no_phone");
    } else {
      add("unmapped_required");
    }
  }
  return reasons;
}

export type GenericBuildInput = MapContext & {
  packageId: string;
  applicationId: string;
  applyUrl: string;
  // The first page as the generic reader read it (checkGenericCollected).
  page: GenericFormPage;
  // Picks to check; code's own (codePicks) when none are given.
  picks?: readonly FieldPick[];
  // The job site's account step (ADR-0039 item 1, NS-322), when the page is behind one: the
  // registry's tenant and email, and the mode its stored status gives. The Gate derives it again.
  account?: PackageAccount | null;
};

export type GenericBuilt = { package: GenericApplicationPackage; sha256: string };

// Builds the package Paul approves for a generic form's first page, or says what needs him.
// Optional fields with no value stay blank. No later-page values yet: a form with a second page
// stops at it as a handoff (ADR-0034 item 6 comes with its own slice).
export function buildGenericPackage(
  input: GenericBuildInput,
): Result<GenericBuilt, GenericNeedsHuman | InvalidGenericPackage> {
  const picks = input.picks ?? codePicks(input.page, input);
  const checked = checkFieldMap(input.page, picks, input);
  const reasons = needsCodes(input.page, checked, input);
  if (Object.keys(reasons).length > 0) return err({ kind: "NeedsHuman", reasons });
  // Checked before parsing so it reads as Paul's code, not a bad package; the schema refuses it too.
  if (!isApplicationShaped(checked.fields)) {
    return err({ kind: "NeedsHuman", reasons: { not_a_form: 1 } });
  }
  const parsed = parseGenericPackage({
    packageId: input.packageId,
    applicationId: input.applicationId,
    ats: "generic",
    applyUrl: input.applyUrl,
    contact: input.contact,
    resume: input.resume,
    // Named only when a field takes it, so a package with no letter hashes as before (NS-390).
    ...(input.coverLetter &&
    checked.fields.some((f) => f.key.source === "file" && f.key.file === "cover_letter")
      ? { coverLetter: input.coverLetter }
      : {}),
    firstPage: { page: input.page, fields: checked.fields },
    laterPageValues: [],
    ...(input.account ? { account: input.account } : {}),
  });
  if (!parsed.ok) return parsed;
  return ok({ package: parsed.value, sha256: genericPackageSha256(parsed.value) });
}
