import {
  askedAs,
  CANONICAL_QUESTIONS,
  type ContactDetails,
  type ContactKeyField,
  contactValue,
  err,
  FACTUAL_FIELDS,
  type FactualField,
  type GenericApplicationPackage,
  type GenericField,
  type GenericFormPage,
  genericPackageSha256,
  type InvalidGenericPackage,
  isApplicationShaped,
  isCoverLetterLabel,
  isDisguisedLabel,
  isKnownWording,
  isLookupBox,
  isNegatedQuestion,
  isResumeLabel,
  LOOKUP_KEY,
  type MappedField,
  namesCoverLetter,
  ok,
  type PackageAccount,
  type PackageFile,
  parseGenericPackage,
  type Result,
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
  // The tailored PDF the package uploads; its name is the file field's value.
  resume: PackageFile;
  // Paul's current cover letter, else the one drafted for this application (NS-390): the PDF a
  // required cover letter upload takes. Absent or null when there is none.
  coverLetter?: PackageFile | null;
  settings: readonly Setting[];
  // The newest banked answer per canonical question.
  bank: ReadonlyMap<string, BankEntry>;
  // The job's company, for a banked answer's {company} slot.
  company: string | null;
  // This application's approved answers to its own unmatched questions (NS-374 item 10), by the
  // field's locator, with the question each was approved for.
  fieldAnswers?: ReadonlyMap<string, { question: string; text: string }>;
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

// A label as a plain lowercase phrase: NFKC, the required marks and trailing colon dropped,
// whitespace collapsed. Used only to compare against fixed phrases, never to match questions.
function plain(label: string): string {
  return marksOff(label).replace(/^(your|legal|preferred) /, "");
}
// A label folded (NFKC, case) with its required marks, stars and colons dropped, before plain()
// drops a leading "your", "legal" or "preferred".
function marksOff(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\(required\)|\(optional\)/g, " ")
    .replace(/[*:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Contact fields by their whole label, never by a word inside it: "Referrer's email" or "Hiring
// manager's phone" is not Paul's. A label not listed here is no contact field.
const CONTACT_LABELS: Record<ContactKeyField, readonly string[]> = {
  firstName: ["first name", "given name", "forename"],
  lastName: ["last name", "surname", "family name"],
  // Paul's first and last name joined (NS-401): Ashby's one "Name" box. "Your name" and "Legal
  // name" read as "name"; a preferred name is a nickname, so it never takes this (below).
  fullName: ["name", "full name"],
  email: [
    "email",
    "e-mail",
    "email address",
    "e-mail address",
    "confirm email",
    "confirm email address",
  ],
  phone: [
    "phone",
    "phone number",
    "mobile",
    "mobile phone",
    "mobile number",
    "mobile phone number",
    "telephone",
    "telephone number",
    "cell phone",
    "cell phone number",
  ],
};
// The name fields: a preferred one is what Paul goes by, which only he can say, never his legal name.
const NAME_FIELDS: ReadonlySet<string | null> = new Set(["firstName", "lastName", "fullName"]);
function fieldOfText(text: string): keyof typeof CONTACT_LABELS | null {
  for (const [field, labels] of Object.entries(CONTACT_LABELS)) {
    if (labels.includes(text)) return field as keyof typeof CONTACT_LABELS;
  }
  return null;
}
function contactFieldOf(label: string): keyof typeof CONTACT_LABELS | null {
  const text = plain(label);
  // "Preferred name", "Preferred first name": a name Paul goes by (a preferred email is still his).
  if (marksOff(label).startsWith("preferred ") && NAME_FIELDS.has(fieldOfText(text))) return null;
  return fieldOfText(text);
}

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

// Whether every word of the label is the canonical question's own wording (its text or examples),
// a filler word, the company's whole name or, for a setting, its whole qualifier (NS-277's rule).
// "Are you authorized to work in a country other than the United States?" or "Will your spouse
// require visa sponsorship?" matches a factual question but asks something else: never answered.
export function knownWording(
  label: string,
  canonicalId: string,
  company: string,
  qualifier = "",
): boolean {
  const canonical = CANONICAL_QUESTIONS.find((q) => q.id === canonicalId);
  if (canonical === undefined) return false;
  const escaped = qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rest =
    qualifier === ""
      ? label
      : label.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"), " ");
  return isKnownWording(rest, canonical, company);
}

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
    // An address part fills only an Oracle site's sections (NS-391 slice 4b): the general filler
    // never reads a label as one.
    case "address":
      return { ok: false, reason: "not_matched" };
    case "setting": {
      if (!isFreeText(field) && !isChoice(field)) return { ok: false, reason: "kind_mismatch" };
      // Code answers the label from the settings itself; the pick stands only if that answer used
      // exactly the setting the key names (ADR-0034 item 4).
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
      if (
        match.status !== "matched" ||
        match.canonical.id !== key.code ||
        narrativeKindOf(match.canonical.id) === null ||
        // Every word of the label known (the Gate's high-confidence rule): "Why Example Corp? Also
        // list your salary" matches, but the extra ask is never answered with the banked text.
        !knownWording(label, match.canonical.id, ctx.company ?? "")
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
      // still asks exactly what he approved it for, and only into a text box.
      if (!isFreeText(field)) return { ok: false, reason: "kind_mismatch" };
      const found = ctx.fieldAnswers?.get(field.locator);
      if (found === undefined) return { ok: false, reason: "no_value" };
      if (found.question !== askedAs(label)) return { ok: false, reason: "not_matched" };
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
  page: Pick<GenericFormPage, "fields">,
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
    // "Do you NOT need sponsorship?", or a label hiding a "not" (ADR-0034 item 4): never filled.
    if (isNegatedQuestion(field.label) || isDisguisedLabel(field.label)) {
      miss("label_refused");
      continue;
    }
    const resolved = resolve(field, field.label, key, ctx);
    if (!resolved.ok) {
      miss(resolved.reason);
      continue;
    }
    let value = resolved.value;
    let optionIndex: number | null = null;
    if (isLookupBox(field)) {
      // A lookup box (NS-401) has no options to pick: it takes only Paul's stored location, as
      // text, which the driver types and matches against the site's own suggestions.
      if (key.source !== "setting" || key.field !== LOOKUP_KEY.field || key.qualifier !== null) {
        miss("kind_mismatch");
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
    fields.push({ locator: field.locator, key, optionIndex, value });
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
  if (isFreeText(field) && own !== undefined && own.question === askedAs(label)) {
    return { source: "this_application" };
  }
  const contact = contactFieldOf(label);
  if (contact !== null) return { source: "contact", field: contact };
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

// The required free-text questions of a generic page a drafter may draft for (NS-374 item 10),
// as `draftableQuestions` gives them for a Greenhouse form. A narrative question with no banked
// answer is asked in the canonical wording, its answer banked for reuse; any other question code
// can't answer is asked in the employer's own words, for this application only, after them. A
// negated, disguised or unlabelled field, a choice, a file, an optional field and a value that
// can't fit are never offered: the general filler gives such fields no value anyway.
export function genericDraftable(
  page: Pick<GenericFormPage, "fields">,
  ctx: MapContext,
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
    if (!miss.required || field === undefined || label === null || !isFreeText(field)) continue;
    if (isNegatedQuestion(label) || isDisguisedLabel(label)) continue;
    const key = picks.get(miss.locator) ?? null;
    if (key?.source === "answer" && miss.reason === "no_value") {
      const match = matchQuestion(label);
      const canonical = CANONICAL_QUESTIONS.find((q) => q.id === key.code);
      if (match.status !== "matched" || canonical === undefined) continue;
      banked.push({
        fieldName: field.locator,
        canonicalId: key.code,
        confidence: match.confidence,
        question: genericWording(canonical.text),
        maxLength: field.maxLength,
      });
      continue;
    }
    // Code found nothing for it, or a banked answer it can't take (its other words): the
    // employer's own question. A value that is there but doesn't fit is Paul's to shorten.
    if (miss.reason !== "no_pick" && miss.reason !== "not_matched") continue;
    const question = askedAs(label);
    if (question.length === 0 || /\p{Cc}/u.test(question)) continue;
    own.push({
      fieldName: field.locator,
      canonicalId: fieldAnswerId(field.locator, question),
      confidence: 0,
      question,
      maxLength: field.maxLength,
      thisApplication: true,
    });
  }
  return [...banked, ...own];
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
