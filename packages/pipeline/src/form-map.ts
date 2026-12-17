import {
  CANONICAL_QUESTIONS,
  type ContactKeyField,
  contactValue,
  FACTUAL_FIELDS,
  type FactualField,
  GENERIC_FIELD_KINDS,
  type GenericField,
  type GenericFormPage,
  MAX_LABEL_CHARS,
  ValueKey,
} from "@northstar/domain";
import type { LlmGateway, Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { QUALIFIED_FIELDS } from "@northstar/profile";
import { loadPrompt } from "@northstar/prompts";
import { z } from "zod";
import type { FieldPick, MapContext } from "./generic.js";

// The form-map route (NS-162 item 3, ADR-0034 item 3): for a page the general reader read, the
// model proposes which of Paul's stored values each field takes, as an index into a menu of value
// keys. It never sees or writes a value: the menu holds plain descriptions only ("Your email
// address"), and the page's labels and options (the employer's untrusted text) sit in one
// untrusted block. Its picks only add to code's own (`mapPicks`), and `checkFieldMap` still
// decides each one: a pick stands only where code's own reading of the label is that key. Off by
// default until Paul records real fixtures (ADR-0016 item 8); no caller yet.

export const FORM_MAP_VERSION = 1;

// The most fields the model reads: a long page's first 100 labelled fields. Fields past it keep
// code's picks only. 100 × (200 + 10 × 200) characters keeps a request well inside the context.
export const MAX_MAPPED_FIELDS = 100;
// The most options shown per choice field: enough to tell a Yes/No from a list of countries. The
// model never picks an option; code finds the one equal to the value.
export const MAX_SHOWN_OPTIONS = 10;

// One entry of the menu: the key code resolves, and the words the model reads. The words name
// what the value is, never the value itself (ADR-0034 item 3).
export type MenuEntry = { key: ValueKey; description: string };

// What the route renders. `fields` are untrusted; `menu` is built by code from Paul's own records.
// A schema too, so an eval case is checked as the route reads it.
export const FormMapField = z
  .object({
    kind: z.enum(GENERIC_FIELD_KINDS),
    required: z.boolean(),
    label: z.string().min(1).max(MAX_LABEL_CHARS),
    options: z.array(z.string().max(MAX_LABEL_CHARS)).max(MAX_SHOWN_OPTIONS),
  })
  .strict();
export type FormMapField = z.infer<typeof FormMapField>;
export const FormMapInput = z
  .object({
    fields: z.array(FormMapField).max(MAX_MAPPED_FIELDS),
    menu: z.array(z.object({ key: ValueKey, description: z.string().min(1) }).strict()),
  })
  .strict();
export type FormMapInput = z.infer<typeof FormMapInput>;

// The answer: per field number, one menu index or null. Integers only, so no label text, value
// or instruction can come back through it.
export const FormMapOutput = z
  .object({
    picks: z
      .array(
        z
          .object({
            field: z.number().int(),
            key: z.number().int().nullable(),
          })
          .strict(),
      )
      .max(MAX_MAPPED_FIELDS),
  })
  .strict();
export type FormMapOutput = z.infer<typeof FormMapOutput>;

const CONTACT_WORDS: Record<ContactKeyField, string> = {
  firstName: "Your first name",
  lastName: "Your last name",
  fullName: "Your full name (first and last name)",
  email: "Your email address",
  phone: "Your phone number",
};

const FACTUAL_SET: ReadonlySet<string> = new Set(FACTUAL_FIELDS);
const isFactualField = (field: string): field is FactualField => FACTUAL_SET.has(field);

// A canonical question's wording with its slot filled: the qualifier for a keyed setting (Paul's
// own stored country, skill or company), "the company" for a banked answer's {company}.
const fillSlots = (text: string, slot: string) =>
  text.replace(/\{(country|skill|company)\}/g, slot);

// The menu, in a fixed order, from the candidate's own records only (ADR-0034 item 3; never a vault
// secret or a verification code, ADR-0010): each contact detail that has a value, each stored
// factual setting, each banked answer, and the resume.
export function formMenu(ctx: MapContext): MenuEntry[] {
  const menu: MenuEntry[] = [];
  for (const field of Object.keys(CONTACT_WORDS) as ContactKeyField[]) {
    if (contactValue(ctx.contact, field) === null) continue;
    menu.push({ key: { source: "contact", field }, description: CONTACT_WORDS[field] });
  }
  for (const setting of ctx.settings) {
    const field = setting.field;
    if (!isFactualField(field)) continue;
    const canonical = CANONICAL_QUESTIONS.find((q) => q.factualField === field);
    if (canonical === undefined) continue;
    // An unkeyed field's stored qualifier is empty; its key says null, as codePicks does.
    const qualifier =
      QUALIFIED_FIELDS.has(field) && setting.qualifier !== "" ? setting.qualifier : null;
    if (QUALIFIED_FIELDS.has(field) && qualifier === null) continue;
    const key: ValueKey = { source: "setting", field, qualifier };
    if (menu.some((m) => sameKey(m.key, key))) continue;
    menu.push({
      key,
      description: `Your answer to: ${fillSlots(canonical.text, qualifier ?? "the company")}`,
    });
  }
  for (const code of [...ctx.bank.keys()].sort()) {
    const canonical = CANONICAL_QUESTIONS.find((q) => q.id === code);
    if (canonical === undefined || canonical.kind === "factual") continue;
    // Checked by the key's own schema: only a catalog code is ever a key.
    const key = ValueKey.safeParse({ source: "answer", code: canonical.id });
    if (!key.success) continue;
    menu.push({
      key: key.data,
      description: `Your saved answer to: ${fillSlots(canonical.text, "the company")}`,
    });
  }
  menu.push({ key: { source: "file", file: "resume" }, description: "Your resume (a PDF file)" });
  return menu;
}

const sameKey = (a: ValueKey, b: ValueKey) => JSON.stringify(a) === JSON.stringify(b);

// The fields the model reads, with each one's place on the page: labelled fields only (a field
// with no label can only be none, ADR-0034 item 2), at most MAX_MAPPED_FIELDS of them.
export function mappableFields(page: GenericFormPage): { place: number; field: GenericField }[] {
  return page.fields
    .map((field, place) => ({ place, field }))
    .filter((f) => f.field.label !== null)
    .slice(0, MAX_MAPPED_FIELDS);
}

export function formMapInput(page: GenericFormPage, ctx: MapContext): FormMapInput {
  return {
    fields: mappableFields(page).map(({ field }) => ({
      kind: field.kind,
      required: field.required,
      label: field.label ?? "",
      options: field.options.slice(0, MAX_SHOWN_OPTIONS),
    })),
    menu: formMenu(ctx),
  };
}

// Each field on one line as JSON, so a label can't break the list's shape (a quote or a bracket in
// it stays inside its string). Every `<` is written as `\u003c`, so a label can't write a tag such as
// a fake `<menu>` either. The whole list is one untrusted block.
export function renderFields(fields: readonly FormMapField[]): string {
  return fields
    .map((f, i) =>
      JSON.stringify({
        field: i,
        kind: f.kind,
        required: f.required,
        label: f.label,
        options: f.options,
      }).replace(/</g, "\\u003c"),
    )
    .join("\n");
}

export function renderMenu(menu: readonly MenuEntry[]): string {
  return ["<menu>", ...menu.map((m, i) => `[${i}] ${m.description}`), "</menu>"].join("\n");
}

// No tools. The fields are an employer's page (untrusted, NFR-SEC-004); the menu is code's own text.
export function formMapRoute(): Route<FormMapInput, FormMapOutput> {
  const prompt = loadPrompt("form-map", FORM_MAP_VERSION);
  return {
    name: "form-map",
    // ADR-0076: re-recorded on this tier (NS-480); it passed at least its Opus baseline.
    tier: "small",
    prompt,
    // Matching short labels to a short menu: low effort, with the eval as the check.
    effort: "low",
    maxTokens: 4_000,
    timeoutMs: 60_000,
    // Part of preparing a package, not on the fresh-posting path (ADR-0021).
    priority: "normal",
    output: FormMapOutput,
    render: (input) => ({
      stable: [],
      volatile: [
        untrustedBlock("form_fields", renderFields(input.fields)),
        renderMenu(input.menu),
      ].join("\n\n"),
    }),
  };
}

// The route's answer as picks, by the fields' locators. A field number or menu index out of range
// is dropped, and so is every pick for a field the answer names twice (it can't be both).
export function picksFromOutput(
  output: FormMapOutput,
  page: GenericFormPage,
  menu: readonly MenuEntry[],
): FieldPick[] {
  const fields = mappableFields(page);
  const seen = new Map<number, number | null>();
  const twice = new Set<number>();
  for (const pick of output.picks) {
    if (seen.has(pick.field)) twice.add(pick.field);
    else seen.set(pick.field, pick.key);
  }
  const picks: FieldPick[] = [];
  for (const [number, index] of seen) {
    if (twice.has(number)) continue;
    const field = fields[number];
    if (field === undefined || index === null) continue;
    const entry = menu[index];
    if (entry === undefined) continue;
    picks.push({ locator: field.field.locator, key: entry.key });
  }
  return picks;
}

// The model's picks for a page, or none. Off, a page with nothing labelled, a refusal, a cut-off
// answer or invalid output all give none, so the caller keeps code's picks alone. A transport
// error or HeldBack throws, so the caller retries (as confirmQuestion does).
export async function modelPicks(
  deps: { gateway: LlmGateway; enabled?: boolean },
  page: GenericFormPage,
  ctx: MapContext,
): Promise<FieldPick[]> {
  if (deps.enabled !== true) return [];
  const input = formMapInput(page, ctx);
  if (input.fields.length === 0) return [];
  const outcome = await deps.gateway.call(formMapRoute(), input);
  if (outcome.kind !== "Ok") return [];
  return picksFromOutput(outcome.output, page, input.menu);
}

// Code's picks first: the model's fill only fields code left with none. The result goes to
// checkFieldMap like any other picks, which refuses a pick code's own reading of the label doesn't
// back (ADR-0034 item 4).
export function mapPicks(code: readonly FieldPick[], model: readonly FieldPick[]): FieldPick[] {
  const byLocator = new Map<string, FieldPick["key"]>();
  for (const pick of code) if (!byLocator.has(pick.locator)) byLocator.set(pick.locator, pick.key);
  for (const pick of model) {
    if ((byLocator.get(pick.locator) ?? null) === null) byLocator.set(pick.locator, pick.key);
  }
  return [...byLocator].map(([locator, key]) => ({ locator, key }));
}
