import { createHash } from "node:crypto";
import { z } from "zod";
import { accountTenantOf, workdayApplication } from "./account-tenant.js";
import { ContactDetails, PackageFile } from "./apply-package.js";
import { decodeGreenhouseSelection, usableChoiceLabels } from "./asked-as.js";
import { canonicalJson } from "./canonical-json.js";
import type { Setting } from "./factual-answer.js";
import { isBrandedGreenhouseSource } from "./greenhouse-careers.js";
import { isOracleCareersHost } from "./oracle-tenant.js";
import { PackageAccount } from "./package-account.js";
import { POSTAL_ADDRESS_FIELDS } from "./postal-address.js";
import { CANONICAL_QUESTIONS, FACTUAL_FIELDS, KNOWN_WORDING_FIELDS } from "./question-canon.js";
import { isDisguisedLabel } from "./question-reuse.js";
import { err, ok, type Result } from "./result.js";

// These application hosts are shared across companies. Never provision a
// host-wide account or bypass the corresponding adapter pause.
export function hostedAdapter(host: string): "lever" | "workable" | null {
  const name = host.toLowerCase().replace(/\.+$/, "");
  if (name === "jobs.lever.co" || name === "jobs.eu.lever.co") return "lever";
  if (name === "apply.workable.com") return "workable";
  return null;
}

// A host alone never opts a site into registration. This key is used only
// after the reader recognized a candidate portal on the exact job URL.
export function portalTenant(url: string) {
  const host = genericHost(url);
  if (
    !host ||
    isOracleCareersHost(host) ||
    isBrandedGreenhouseSource(url) ||
    hostedAdapter(host) !== null ||
    host.length > 180 ||
    !/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(host) ||
    /(?:^|\.)(?:myworkdayjobs|oraclecloud|ashbyhq|greenhouse|lever|workable|smartrecruiters|google|deloitte|apple)\.(?:com|io)$/.test(
      host,
    )
  )
    return null;
  return { tenantKey: `portal:${host}`, tenantUrl: `https://${host}/` };
}

// The general form filler's package (ADR-0034, NS-316 slice 4): what Paul approves before Northstar
// fills a form on a site with no deterministic adapter. Plain data only; nothing files, reads or
// submits one yet. The Gate's filing path and the driver come in later slices.
//
// Paul approves exactly what is typed and where (ADR-0034 item 5): the first page itself (its field
// list, hashed by `fieldListSha256`), the map from each field to a value key, and the resolved
// value. Values for later pages come only from an explicit list (item 6). Labels, options and
// locators are the employer's untrusted text: hashed and shown, never acted on.

// A field's kind, as the page reader reports it (item 2).
export const GENERIC_FIELD_KINDS = [
  "text",
  "textarea",
  "select",
  "radio_group",
  "checkbox_group",
  "combobox",
  "file",
] as const;

// Ashby's city picker offers New York City for the Bronx. This value belongs in the package
// review before any click; the candidate's stored borough and any address fields keep their value.
export function ashbyCityPickerValue(
  host: string | undefined,
  field: { locator: string; kind: string | null } | undefined,
  value: string,
): string {
  if (
    host === "jobs.ashbyhq.com" &&
    field?.locator === "path:_systemfield_location" &&
    field.kind === "combobox" &&
    /^bronx\s*,\s*(?:ny|new york)(?:\s*,\s*(?:us|usa|united states))?$/i.test(value.trim())
  ) {
    return "New York City, New York, United States";
  }
  return value;
}
export const GenericFieldKind = z.enum(GENERIC_FIELD_KINDS);
// Kinds whose value is one of the field's own options, picked by index (item 4).
const CHOICE_KINDS: ReadonlySet<string> = new Set([
  "select",
  "radio_group",
  "checkbox_group",
  "combobox",
]);

// A dropdown may list thousands of choices (NS-496): every country, or every university. It is
// picked by place, and Paul answers one he must from a dropdown too, so it may hold up to 5,000
// (the page reader keeps one more, so a longer list it cut is never taken as whole), within the
// page's total of 20,000. A radio or checkbox group is laid out on the page: 100 is plenty there.
export const MAX_GENERIC_FIELDS = 200;
export const MAX_GENERIC_OPTIONS = 100;
export const MAX_SELECT_OPTIONS = 5000;
export function genericOptionLimit(kind: string): number {
  return kind === "select" ? MAX_SELECT_OPTIONS : MAX_GENERIC_OPTIONS;
}
export const MAX_LABEL_CHARS = 200;
// A field's label (its question) may be longer than an option (NS-490): consent and legal
// questions often run past 200 characters. 1,000 is the most a stored question keeps (`askedAs`,
// answer_draft.question's bound), so a label this long is still compared whole.
export const MAX_QUESTION_LABEL_CHARS = 1000;
// At most this many pages a run fills (item 6); also the most fields one later-page value may fill.
export const MAX_GENERIC_PAGES = 10;
// At most this many values Paul allows for later pages: a form's usual questions, with room.
export const MAX_LATER_PAGE_VALUES = 50;

// Characters a label, option or value may never hold: controls, invisible formatting characters
// (`\p{Cf}`: U+200B, U+202E…), and blank-looking ones (Hangul fillers, the braille blank). The
// combining grapheme joiner and variation selectors are matched apart, as company-snapshot.ts does.
// The reader reads such a label as no label.
const BLANKS = /[\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/u;
const JOINERS = /\u034F|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/u;
const hasHidden = (text: string): boolean =>
  /\p{Cc}/u.test(text) || BLANKS.test(text) || JOINERS.test(text);
// A value may also hold line breaks and tabs (a textarea answer), nothing else hidden.
const hasHiddenInValue = (text: string): boolean => hasHidden(text.replace(/[\n\t]/g, ""));
const shownText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => !hasHidden(text), { message: "hidden character" });
// A locator is the field's name, else its id, else a position path: printable ASCII only, so it is
// one unambiguous selector input; anything else, the reader gives a position path instead.
const Locator = z.string().regex(/^[\x21-\x7E]{1,300}$/);

// One answerable field as the page reader lists it. A label with hidden characters is read as none
// (null), so it can only map to nothing (item 2).
export const GenericField = z
  .object({
    locator: Locator,
    kind: GenericFieldKind,
    required: z.boolean(),
    label: shownText(MAX_QUESTION_LABEL_CHARS).nullable(),
    options: z.array(shownText(MAX_LABEL_CHARS)).max(MAX_SELECT_OPTIONS),
    maxLength: z.number().int().positive().max(1_000_000).nullable(),
  })
  .strict()
  .refine((field) => field.options.length <= genericOptionLimit(field.kind), {
    message: "too many options",
    path: ["options"],
  });
export type GenericField = z.infer<typeof GenericField>;
export const isSingleChoiceKind = (kind: string | null): boolean =>
  kind === "select" || kind === "radio_group";

// A field Paul's own answer for this application may set to one of its options (NS-374 item 10):
// a pick-one field, or since NS-489 a checkbox group with a single box (a required acknowledgement
// such as "I understand next steps come by email"), where choosing its one option ticks it. A
// group of several boxes takes several picks, which an answer can't give, so it stays out.
export const takesOwnChoice = (field: { kind: string | null; options: readonly string[] }) =>
  isSingleChoiceKind(field.kind) || (field.kind === "checkbox_group" && field.options.length === 1);

// A group of several boxes Paul may tick more than one of (NS-498), such as "Languages (check all
// that apply)". Offered whole or not at all: every label must be clear and distinct, since his
// answer is stored as text, one ticked label per line in the form's order (the limits are
// decodeGreenhouseSelection's, which reads it back).
export const takesSeveralChoices = (field: {
  kind: string | null;
  options: readonly string[];
}): boolean =>
  field.kind === "checkbox_group" &&
  field.options.length > 1 &&
  field.options.length <= 50 &&
  usableChoiceLabels(field.options) &&
  field.options.every(
    (o) => o.length <= 500 && !/[\p{Zl}\p{Zp}]/u.test(o) && !isDisguisedLabel(o),
  ) &&
  field.options.join("\n").length <= 5000;

// The boxes a stored answer ticks, by place in the form's order, or null when it isn't exactly
// some of this field's labels.
export function selectionIndexes(
  field: { kind: string | null; options: readonly string[] },
  text: string,
): number[] | null {
  if (!takesSeveralChoices(field)) return null;
  const picked = decodeGreenhouseSelection(field.options, text);
  return picked === null ? null : picked.map((label) => field.options.indexOf(label));
}

// Hybrid includes office attendance. Match the entire question so a schedule,
// start date, commute, relocation or another condition cannot ride on that Yes.
export function officeAttendance(
  label: string | null,
  kind: string | null,
  options: readonly string[],
  settings: readonly Setting[],
): boolean {
  if (
    !label ||
    !isSingleChoiceKind(kind) ||
    options.length !== 2 ||
    !options.some((o) => /^yes$/i.test(o)) ||
    !options.some((o) => /^no$/i.test(o))
  )
    return false;
  const saved = (field: string) =>
    settings.findLast((s) => s.field === field && s.qualifier === "")?.value;
  const arrangement = saved("work_arrangement");
  if (arrangement !== "hybrid" && arrangement !== "onsite") return false;
  const question = label.trim().replace(/ +/g, " ").replace(/\?$/, "");
  const ask =
    /^(?:can you|are you (?:able|willing|available) to) work (?:in[ -]person|on[ -]?site|in (?:an|the) office)(?: (?:at|in|from|out of) (?:our |the )?(?:(.+?) )?office)?$/i.exec(
      question,
    );
  if (!ask) return false;
  const place = ask[1];
  if (!place) return true;
  const location = saved("current_location")?.trim();
  if (!location) return false;
  if (/^(?:nyc|new york(?: city)?)(?: soho)?$/i.test(place)) {
    return /^(?:nyc|new york(?: city)?|(?:the )?bronx|brooklyn|queens|manhattan|staten island)(?:,\s*(?:ny|new york))?(?:,\s*(?:us|usa|united states))?$/i.test(
      location,
    );
  }
  // For other offices require the full city name, never a substring or a state.
  return (
    /^[a-z]+(?:[ -][a-z]+)*$/i.test(place) &&
    location.split(",")[0]?.trim().toLowerCase() === place.toLowerCase()
  );
}

// A choice approval binds the employer's wording and the exact option list the user saw.
export function genericChoiceAnswerId(
  locator: string,
  question: string,
  options: readonly string[],
): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([locator, question, options]))
    .digest("hex");
  return `field-${hash.slice(0, 16)}`;
}

// The same for a group of several boxes (NS-498). Its own kind of id, so an answer picking one
// option and one ticking several never stand in for each other.
export function genericSelectionId(
  locator: string,
  question: string,
  options: readonly string[],
): string {
  const hash = createHash("sha256")
    .update(JSON.stringify(["checkboxes", locator, question, options]))
    .digest("hex");
  return `field-${hash.slice(0, 16)}`;
}

// One page of a form: where it posts and its fields in page order.
export const GenericFormPage = z
  .object({
    // The form's `action` host, lowercased; the page's own host when it has no action.
    actionHost: z
      .string()
      .max(253)
      .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/),
    method: z.enum(["get", "post"]),
    fields: z.array(GenericField).max(MAX_GENERIC_FIELDS),
  })
  .strict()
  .refine((page) => new Set(page.fields.map((f) => f.locator)).size === page.fields.length, {
    message: "duplicate locator",
    path: ["fields"],
  })
  .refine(
    (page) =>
      page.fields.reduce((sum, f) => sum + f.options.length, 0) <=
      MAX_GENERIC_FIELDS * MAX_GENERIC_OPTIONS,
    {
      message: "too many options on this page",
      path: ["fields"],
    },
  );
export type GenericFormPage = z.infer<typeof GenericFormPage>;

const CANON_CODES = CANONICAL_QUESTIONS.map((q) => q.id) as [string, ...string[]];

// The contact details a field may take (NS-401): Paul's stored ones, plus his full name, which is
// his stored first and last name joined (Ashby asks one "Name" box), never a stored value of its own.
export const CONTACT_KEY_FIELDS = ["firstName", "lastName", "fullName", "email", "phone"] as const;
export type ContactKeyField = (typeof CONTACT_KEY_FIELDS)[number];

// The value a contact key gives from Paul's details: the full name only when both parts are there.
export function contactValue(
  contact: { firstName: string; lastName: string; email: string; phone: string | null },
  field: ContactKeyField,
): string | null {
  if (field !== "fullName") return contact[field];
  const first = contact.firstName.trim();
  const last = contact.lastName.trim();
  return first !== "" && last !== "" ? `${first} ${last}` : null;
}

// Where a value comes from: never a value, never free text (item 3). A structured key, so nothing
// about it is encoded in a string a later slice would have to parse.
export const ValueKey = z.discriminatedUnion("source", [
  z
    .object({
      source: z.literal("contact"),
      field: z.enum(CONTACT_KEY_FIELDS),
    })
    .strict(),
  z
    .object({
      source: z.literal("setting"),
      field: z.enum(FACTUAL_FIELDS),
      // The stored qualifier exactly as `parseQualifier` keeps it (a country, a skill, a company),
      // or null for an unkeyed field.
      qualifier: z
        .string()
        .min(1)
        .max(100)
        .refine((q) => q === q.trim() && !/\p{Cc}/u.test(q), { message: "not a stored qualifier" })
        .nullable(),
    })
    .strict(),
  z.object({ source: z.literal("answer"), code: z.enum(CANON_CODES) }).strict(),
  // The tailored resume, or (NS-390) the cover letter the package names: each a stored PDF by its
  // SHA-256, never a value.
  z.object({ source: z.literal("file"), file: z.enum(["resume", "cover_letter"]) }).strict(),
  // One part of Paul's stored postal address. The Gate resolves it from `profile_address` for
  // Oracle sections or an exactly labelled text field on an explicitly approved first page.
  z.object({ source: z.literal("address"), field: z.enum(POSTAL_ADDRESS_FIELDS) }).strict(),
  // Paul's approved answer to this application's own question in this very field (NS-374 item
  // 10): the field is the mapped field's own locator, so the key holds nothing else. Only on the
  // first page, on a free-text or single-choice field; the Gate reads the answer again from storage.
  z.object({ source: z.literal("this_application") }).strict(),
  // Paul's newest school from his profile (NS-497), only for a question asking exactly that
  // (asksLatestSchool). The Gate reads it again from the current resume import.
  z.object({ source: z.literal("education"), field: z.literal("school") }).strict(),
]);
export type ValueKey = z.infer<typeof ValueKey>;

const Value = z
  .string()
  .max(10_000)
  .refine((text) => !hasHiddenInValue(text), { message: "hidden character" });

// One mapped field of the first page: which key fills it, the option picked for a choice, and the
// resolved value Paul sees and approves.
export const MappedField = z
  .object({
    locator: Locator,
    key: ValueKey,
    // A choice field's picked option, by index into the field's own options; null for free text.
    optionIndex: z.number().int().min(0).nullable(),
    // The boxes to tick in a group of several (NS-498), in the form's order; optionIndex is then
    // null and the value is their labels, one per line. Absent otherwise, so other packages keep
    // their hash.
    optionIndexes: z.array(z.number().int().min(0)).min(1).max(50).optional(),
    value: Value,
  })
  .strict();
export type MappedField = z.infer<typeof MappedField>;

// A value Paul allowed for later pages (item 6): the key, its resolved value, and how many fields
// in the whole application it may fill (1 unless the list says otherwise; at most one per page).
export const LaterPageValue = z
  .object({
    key: ValueKey,
    value: Value,
    maxUses: z.number().int().min(1).max(MAX_GENERIC_PAGES),
  })
  .strict();
export type LaterPageValue = z.infer<typeof LaterPageValue>;

// The settings a package may list for later pages without Paul ticking each one (ADR-0034 item 6,
// NS-162 slice 2): plain facts about him that no form question can make sensitive. Never an
// APPLY-012 field (work authorization, sponsorship, salary), a keyed field whose qualifier would be
// guessed, or NS-397's eligibility questions.
export const LATER_PAGE_PLAIN_FIELDS = [
  "current_location",
  "willing_to_relocate",
  "work_arrangement",
  "earliest_start_date",
  "notice_period",
  "referral_source",
  "linkedin_url",
  "portfolio_url",
] as const satisfies readonly (typeof FACTUAL_FIELDS)[number][];

// Whether a later-page key needs Paul's tick (ADR-0034 item 6): a banked answer, or any setting but
// a plain, unkeyed one. Contact, file and (NS-391) address keys need none: item 6 names only
// APPLY-012 and answer keys, so the Gate accepts them on purpose (they go only to the host Paul
// approved). The producer
// lists none of them anyway. The Gate refuses a key that needs a tick until ticking exists (slice 3).
export function laterValueNeedsTick(key: ValueKey): boolean {
  // An answer for one field of one form: never a later page's (the Gate refuses it there anyway).
  // The school has no later-page rule, so the Gate takes it on the first page only (NS-497).
  if (key.source === "answer" || key.source === "this_application" || key.source === "education")
    return true;
  if (key.source !== "setting") return false;
  return (
    key.qualifier !== null || !(LATER_PAGE_PLAIN_FIELDS as readonly string[]).includes(key.field)
  );
}

// One value key's identity, the same whatever order its fields were written in (NS-162): later
// pages count each key's uses by it, in the mapper and the Apply Gateway alike.
export function valueKeyId(key: ValueKey): string {
  switch (key.source) {
    case "contact":
      return `contact:${key.field}`;
    case "file":
      return `file:${key.file}`;
    case "setting":
      return `setting:${key.field}:${key.qualifier ?? ""}`;
    case "answer":
      return `answer:${key.code}`;
    case "address":
      return `address:${key.field}`;
    case "this_application":
      return "this_application";
    case "education":
      return `education:${key.field}`;
  }
}

// A lookup box (NS-401): a combobox with no fixed options, whose suggestions the site looks up as
// you type (Ashby's location box). It takes only Paul's stored location as text, never an option
// index: the driver types it and clicks the one suggestion equal to it.
export const LOOKUP_KEY = {
  source: "setting",
  field: "current_location",
  qualifier: null,
} as const;
export const isLookupBox = (field: Pick<GenericField, "kind" | "options">): boolean =>
  field.kind === "combobox" && field.options.length === 0;

// What is wrong with a map against its page (item 4), as codes naming the field's locator. Empty
// when every mapped field is on the page and fits it. The one place this rule lives: the Gate, the
// Queue and the driver all call it.
export function mapProblems(page: GenericFormPage, fields: readonly MappedField[]): string[] {
  const byLocator = new Map(page.fields.map((f) => [f.locator, f]));
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const mapped of fields) {
    const field = byLocator.get(mapped.locator);
    if (seen.has(mapped.locator)) problems.push(`duplicate:${mapped.locator}`);
    seen.add(mapped.locator);
    if (field === undefined) {
      problems.push(`not_on_page:${mapped.locator}`);
      continue;
    }
    // Several boxes (NS-498): only Paul's own answer ticks them, and only exactly the ones its
    // text names.
    if (mapped.optionIndexes !== undefined) {
      const picked = selectionIndexes(field, mapped.value);
      if (
        mapped.key.source !== "this_application" ||
        mapped.optionIndex !== null ||
        picked === null ||
        picked.join() !== mapped.optionIndexes.join()
      ) {
        problems.push(`option_mismatch:${field.locator}`);
      }
      continue;
    }
    const isFile = field.kind === "file";
    if (isFile !== (mapped.key.source === "file")) problems.push(`file_mismatch:${field.locator}`);
    if (isLookupBox(field)) {
      const key = mapped.key;
      if (mapped.optionIndex !== null) problems.push(`option_on_lookup:${field.locator}`);
      if (key.source !== "setting" || key.field !== LOOKUP_KEY.field || key.qualifier !== null) {
        problems.push(`lookup_key:${field.locator}`);
      }
    } else if (CHOICE_KINDS.has(field.kind)) {
      // A choice takes only an option equal to the value, picked by its index (item 4).
      if (mapped.optionIndex === null || field.options[mapped.optionIndex] !== mapped.value) {
        problems.push(`option_mismatch:${field.locator}`);
      }
    } else if (mapped.optionIndex !== null) {
      problems.push(`option_on_free_text:${field.locator}`);
    }
    // A directly reviewed answer can also select one exact option.
    if (
      mapped.key.source === "this_application" &&
      field.kind !== "text" &&
      field.kind !== "textarea" &&
      !takesOwnChoice(field)
    ) {
      problems.push(`own_answer_kind:${field.locator}`);
    }
    // A value longer than the field allows stops; it is never cut (ANS-003).
    if (field.maxLength !== null && mapped.value.length > field.maxLength) {
      problems.push(`too_long:${field.locator}`);
    }
  }
  return problems;
}

// Whether a map fills an application form, not just any form on the page (a newsletter box, a
// search, a comment form): the resume goes into a file field, or Paul's first name, last name and
// email all have their own fields. Anything else is never filed (NS-316 slice 8b review): a page's
// one "Email address" box must not take Paul's address under an application's name.
export function isApplicationShaped(fields: readonly MappedField[]): boolean {
  // The resume only: a cover letter box alone is no application (NS-390).
  if (fields.some((f) => f.key.source === "file" && f.key.file === "resume")) return true;
  const contact = new Set(fields.flatMap((f) => (f.key.source === "contact" ? [f.key.field] : [])));
  // A full name never counts here (NS-401 review): "Name" and "Email" is a newsletter's or a
  // contact form's whole shape. Ashby's page counts by its resume box.
  return contact.has("firstName") && contact.has("lastName") && contact.has("email");
}

// Oracle Recruiting Cloud (NS-391 slice 4). Its sections are behind an emailed code, and pressing
// the email step's Next sends that email, so nothing is read before Paul approves: the package is
// the recorded email step plus the values the sections may take (Paul's decision 1 on #817).

// The email step's one field (`specs/NS-391/recorded-oracle.md`); the gateway's reader names it
// the same (`ORACLE.emailName`, held equal by a test there).
export const ORACLE_EMAIL_LOCATOR = "primary-email";
// The e-signature: a name typed into the last page's `fullName`, which signs the employer's
// statement. It is only the part's `signature`, shown apart in To approve, and an Oracle package's
// values never hold Paul's full name (`oracleShapeProblems`): no value in the list can sign.
const SIGNATURE_MAX = 200;

// The settings an Oracle package's sections may take (Paul's decision 3 on #817): work
// authorization, sponsorship and the NS-397 eligibility answers, plus "worked here before" for the
// job's own company only (`oracleSettingAllowed`). Every other setting answers a question the
// recorded sections don't ask.
export const ORACLE_SECTION_SETTINGS: ReadonlySet<string> = new Set([
  "work_authorization",
  "needs_sponsorship",
  "previously_employed",
  ...KNOWN_WORDING_FIELDS,
]);

// Whether one stored setting may go on an Oracle package for a job at `company` (its stored name,
// or null when unknown): the producer and the Gate both ask it.
export function oracleSettingAllowed(
  field: string,
  qualifier: string | null,
  company: string | null,
): boolean {
  if (!ORACLE_SECTION_SETTINGS.has(field)) return false;
  if (field !== "previously_employed") return true;
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const name = company === null ? "" : norm(company);
  return name !== "" && qualifier !== null && norm(qualifier) === name;
}

export const OraclePart = z
  .object({
    // The registry's and vault's key for the employer's site (`oracleTenantOf`).
    tenantKey: z
      .string()
      .max(200)
      .regex(/^oracle:[a-z0-9]+(?:-[a-z0-9]+)*$/),
    // The name the e-signature takes, or null when Paul's name can't be given whole.
    signature: shownText(SIGNATURE_MAX).nullable(),
  })
  .strict();
export type OraclePart = z.infer<typeof OraclePart>;

// The recorded email step as a page: its one required email field, posting to the tenant's own
// host. Our own label: the step's words are the employer's site's, and nothing is read before
// approval. The gateway checks the live step with its own reader, not by this page's hash.
export function oracleEmailPage(tenantHost: string): GenericFormPage {
  return {
    actionHost: tenantHost,
    method: "post",
    fields: [
      {
        locator: ORACLE_EMAIL_LOCATOR,
        kind: "text",
        required: true,
        label: "Email address",
        options: [],
        maxLength: null,
      },
    ],
  };
}

// Why an Oracle package isn't one Northstar may file, as codes; empty when it is. Its first page
// is exactly the email step taking Paul's email, it has no account part (the code is the sign-in,
// no password), and its values give his first name, last name and the resume.
export function oracleShapeProblems(
  pkg: Pick<GenericApplicationPackage, "firstPage" | "laterPageValues" | "account" | "oracle">,
): string[] {
  const problems: string[] = [];
  if (pkg.oracle === undefined) return ["not_oracle"];
  if (pkg.account !== undefined) problems.push("account_part");
  const page = pkg.firstPage.page;
  const field = page.fields[0];
  if (
    page.fields.length !== 1 ||
    field?.locator !== ORACLE_EMAIL_LOCATOR ||
    field.kind !== "text"
  ) {
    problems.push("email_page");
  }
  const mapped = pkg.firstPage.fields;
  const key = mapped[0]?.key;
  if (mapped.length !== 1 || key?.source !== "contact" || key.field !== "email") {
    problems.push("email_map");
  }
  const later = new Set(pkg.laterPageValues.map((v) => valueKeyId(v.key)));
  for (const needed of ["contact:firstName", "contact:lastName", "file:resume"]) {
    if (!later.has(needed)) problems.push(`missing:${needed}`);
  }
  // Paul's full name would be the same words as the e-signature: only the part signs.
  if (later.has("contact:fullName")) problems.push("full_name_value");
  for (const value of pkg.laterPageValues) {
    const key = value.key;
    if (key.source === "setting" && !ORACLE_SECTION_SETTINGS.has(key.field)) {
      problems.push(`setting:${key.field}`);
    }
  }
  return problems;
}

export const GenericApplicationPackage = z
  .object({
    packageId: z.uuid(),
    applicationId: z.uuid(),
    // Never a deterministic adapter's ATS: the Gate reads this as `generic` (ADR-0034 item 9).
    ats: z.literal("generic"),
    applyUrl: z.url({ protocol: /^https$/ }),
    contact: ContactDetails,
    // The tailored PDF, by its SHA-256 (item 4).
    resume: PackageFile,
    // Paul's cover letter, or the one Northstar drafted for this application (NS-390, ADR-0049
    // amending item 4), by its SHA-256: present exactly when a first-page field takes it, so a package without one hashes as
    // it always did. The only other file a generic form is ever given.
    coverLetter: PackageFile.optional(),
    // The first page as read before approval, in full, and its map: so the hash covers every label
    // and option Paul sees, and the map is checked against the page itself.
    firstPage: z
      .object({
        page: GenericFormPage,
        fields: z.array(MappedField).max(MAX_GENERIC_FIELDS),
      })
      .strict()
      .superRefine((first, ctx) => {
        for (const problem of mapProblems(first.page, first.fields)) {
          ctx.addIssue({
            code: "custom",
            message: problem.split(":")[0] ?? "map",
            path: ["fields"],
          });
        }
      }),
    // The only values later pages may use; each key once.
    laterPageValues: z
      .array(LaterPageValue)
      .max(MAX_LATER_PAGE_VALUES)
      .refine((values) => new Set(values.map((v) => canonicalJson(v.key))).size === values.length, {
        message: "duplicate key",
      }),
    // A site behind an account wall (ADR-0039 item 1, NS-322): the account the run signs in to or
    // creates. Absent for every other site, so a package without one hashes as it always did.
    account: PackageAccount.optional(),
    // An Oracle Recruiting Cloud site (NS-391 slice 4): its tenant and the e-signature. Absent for
    // every other site, so a package without one hashes as it always did.
    oracle: OraclePart.optional(),
  })
  .strict()
  .superRefine((pkg, ctx) => {
    // The cover letter is named exactly when a first-page field takes it, and never on a later
    // page: Paul approves it with the page he sees (NS-390).
    const letterFields = pkg.firstPage.fields.filter(
      (f) => f.key.source === "file" && f.key.file === "cover_letter",
    );
    // At most one box takes it: two would send the same file twice under one approval.
    if (letterFields.length > 0 !== (pkg.coverLetter !== undefined) || letterFields.length > 1) {
      ctx.addIssue({ code: "custom", message: "cover_letter", path: ["coverLetter"] });
    }
    const letter = pkg.coverLetter;
    if (letter !== undefined && letterFields.some((f) => f.value !== letter.fileName)) {
      ctx.addIssue({ code: "custom", message: "cover_letter", path: ["firstPage", "fields"] });
    }
    if (pkg.laterPageValues.some((v) => v.key.source === "file" && v.key.file === "cover_letter")) {
      ctx.addIssue({ code: "custom", message: "cover_letter", path: ["laterPageValues"] });
    }
    // An Oracle package's first page is the recorded email step, never an application form by
    // itself: what makes it one is the list of values its sections may take.
    // A form behind a candidate account cannot be seen before sign-in. An empty first page
    // means the user approves only the explicit list, never invented fields.
    const deferred =
      pkg.account &&
      pkg.firstPage.page.fields.length === 0 &&
      pkg.firstPage.page.method === "post" &&
      ((workdayApplication(pkg.applyUrl) === pkg.applyUrl &&
        accountTenantOf(pkg.applyUrl)?.tenantKey === pkg.account.tenantKey) ||
        portalTenant(pkg.applyUrl)?.tenantKey === pkg.account.tenantKey) &&
      pkg.laterPageValues.some((v) => v.key.source === "file" && v.key.file === "resume") &&
      ["firstName", "lastName", "email"].every((field) =>
        pkg.laterPageValues.some((v) => v.key.source === "contact" && v.key.field === field),
      );
    const shaped =
      pkg.oracle === undefined
        ? deferred || isApplicationShaped(pkg.firstPage.fields)
        : oracleShapeProblems(pkg).length === 0;
    if (!shaped) {
      ctx.addIssue({
        code: "custom",
        message: "not_an_application",
        path: ["firstPage", "fields"],
      });
    }
  });
export type GenericApplicationPackage = z.infer<typeof GenericApplicationPackage>;

export type InvalidGenericPackage = { kind: "InvalidGenericPackage"; fields: string[] };

// Checks a generic package; the error names the bad fields, never their values.
export function parseGenericPackage(
  input: unknown,
): Result<GenericApplicationPackage, InvalidGenericPackage> {
  const parsed = GenericApplicationPackage.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
  return err({ kind: "InvalidGenericPackage", fields });
}

// The apply URL's host, lowercased, when the general filler may ever go there (ADR-0034 item 7):
// https, the default port, no credentials, and a dotted public name, never an IP literal,
// `localhost` or a `.localhost` name. Null otherwise. The Gate (filing) and the Apply Gateway
// (submitting) both apply it; the prohibited-site list and the address check are the driver's.
export function genericHost(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return null;
  // An IPv6 literal keeps its brackets in URL.hostname; an IPv4 one is all digits and dots.
  if (host.startsWith("[") || /^[0-9.]+$/.test(host)) return null;
  return host.includes(".") ? host : null;
}

// What a generic submission's requisition names besides its job (ADR-0034 item 7, APPLY-009): the
// apply URL's host and path, with no query or fragment and no trailing slash, so the same form
// reached two ways is one requisition. Null when the URL isn't one genericHost accepts.
export function genericRequisitionTarget(url: string): string | null {
  const host = genericHost(url);
  if (host === null) return null;
  const path = new URL(url).pathname.replace(/\/+$/, "");
  return `${host}${path}`;
}

// SHA-256 (hex) of a page's field list (item 5): per field in page order its locator, kind,
// required flag, label, options and max length, plus the form's action host and method. The page
// is parsed first, so only those keys are hashed; an invalid page throws. A page whose list hashes
// differently at submit time is a changed form.
export function fieldListSha256(page: GenericFormPage): string {
  return createHash("sha256")
    .update(canonicalJson(GenericFormPage.parse(page)))
    .digest("hex");
}

// Whether the form read again after filling is still the one opened (NS-493): its field list
// hashes the same once one change is set aside, the one a page's own script makes to a box group
// Northstar just filled. Pages commonly take `required` off a checkbox or radio group once a box
// in it is ticked (Lever's "Stay Connected" acknowledgement does), which is the filling, not a new
// form. Only for a group in `filled`, only from required to not required, with nothing else about
// it changed: any other change, a field becoming required, or a flag dropped on a field Northstar
// didn't fill, still reads as a changed form.
export function sameFormAfterFill(
  opened: GenericFormPage,
  now: GenericFormPage,
  filled: ReadonlySet<string>,
): boolean {
  const before = new Map(opened.fields.map((f) => [f.locator, f]));
  const settled: GenericFormPage = {
    ...now,
    fields: now.fields.map((field) => {
      const was = before.get(field.locator);
      const droppedByFilling =
        was?.required === true &&
        !field.required &&
        filled.has(field.locator) &&
        (field.kind === "checkbox_group" || field.kind === "radio_group") &&
        was.kind === field.kind;
      return droppedByFilling ? { ...field, required: true } : field;
    }),
  };
  return fieldListSha256(settled) === fieldListSha256(opened);
}

// SHA-256 (hex) of the generic package's canonical JSON: what Paul approves and what the gateway
// will present to verifyApproval. It covers the apply URL, the first page with every label and
// option, the map with its resolved values and the later-page values. The package is parsed first,
// so an invalid one throws.
export function genericPackageSha256(pkg: GenericApplicationPackage): string {
  return createHash("sha256")
    .update(canonicalJson(GenericApplicationPackage.parse(pkg)))
    .digest("hex");
}
