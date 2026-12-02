import { createHash } from "node:crypto";
import { z } from "zod";
import { ContactDetails, PackageFile } from "./apply-package.js";
import { canonicalJson } from "./canonical-json.js";
import { err, ok, type Result } from "./result.js";

// The general form filler's package (ADR-0034, NS-316 slice 4): what Paul approves before Northstar
// fills a form on a site with no deterministic adapter. Plain data only; nothing files, reads or
// submits one yet. The Gate's filing path and the driver come in later slices.
//
// Paul approves exactly what is typed and where (ADR-0034 item 5): the first page's field list
// (by its hash), the checked map from each field to a value key, and the resolved value. Values for
// later pages come only from an explicit list he ticks (item 6).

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
export const GenericFieldKind = z.enum(GENERIC_FIELD_KINDS);

// At most this many fields per page, and this many characters per label (item 2).
export const MAX_GENERIC_FIELDS = 200;
export const MAX_LABEL_CHARS = 200;
// At most this many pages a run fills (item 6).
export const MAX_GENERIC_PAGES = 10;

// One answerable field as the page reader lists it. The locator is the field's name, else its id,
// else a position path in the form; unique within the page. A label with hidden characters is read
// as having none (null).
export const GenericField = z
  .object({
    locator: z.string().min(1).max(300),
    kind: GenericFieldKind,
    required: z.boolean(),
    label: z.string().min(1).max(MAX_LABEL_CHARS).nullable(),
    options: z.array(z.string().max(MAX_LABEL_CHARS)).max(500),
    maxLength: z.number().int().positive().nullable(),
  })
  .strict();
export type GenericField = z.infer<typeof GenericField>;

// One page of a form: where it posts and its fields in page order.
export const GenericFormPage = z
  .object({
    // The form's `action` host, lowercased; the page's own host when it has no action.
    actionHost: z.string().min(1).max(253),
    method: z.enum(["get", "post"]),
    fields: z.array(GenericField).max(MAX_GENERIC_FIELDS),
  })
  .strict()
  .refine((page) => new Set(page.fields.map((f) => f.locator)).size === page.fields.length, {
    message: "duplicate locator",
    path: ["fields"],
  });
export type GenericFormPage = z.infer<typeof GenericFormPage>;

// The value keys the map may name: never a value, only where a value comes from (item 3).
// `setting:<field>[:<qualifier>]` and `answer:<question code>` use plain codes.
const VALUE_KEY =
  /^(contact\.(firstName|lastName|email|phone)|setting:[a-z][a-z_]{0,59}(:[a-z0-9][a-z0-9 ._-]{0,79})?|answer:[a-z][a-z0-9_]{0,79}|file:resume)$/;
export const ValueKey = z.string().regex(VALUE_KEY);

// One mapped field of the first page: which key fills it, the option picked for a choice, and the
// resolved value Paul sees and approves.
export const MappedField = z
  .object({
    locator: z.string().min(1).max(300),
    key: ValueKey,
    // A choice field's picked option, by index into the field's own options; null for free text.
    optionIndex: z.number().int().min(0).nullable(),
    value: z.string().max(10_000),
  })
  .strict();
export type MappedField = z.infer<typeof MappedField>;

// A value Paul allowed for later pages (item 6): the key and its resolved value.
export const LaterPageValue = z.object({ key: ValueKey, value: z.string().max(10_000) }).strict();
export type LaterPageValue = z.infer<typeof LaterPageValue>;

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const GenericApplicationPackage = z
  .object({
    packageId: z.uuid(),
    applicationId: z.uuid(),
    // Never a deterministic adapter's ATS: the Gate reads this as `generic` (ADR-0034 item 9).
    ats: z.literal("generic"),
    applyUrl: z.url({ protocol: /^https$/ }),
    contact: ContactDetails,
    resume: PackageFile,
    // The first page as read before approval, by its hash (`fieldListSha256`), and its map.
    firstPage: z
      .object({
        fieldListSha256: Sha256,
        fields: z.array(MappedField).max(MAX_GENERIC_FIELDS),
      })
      .strict()
      .refine((p) => new Set(p.fields.map((f) => f.locator)).size === p.fields.length, {
        message: "duplicate locator",
        path: ["fields"],
      }),
    // The only values later pages may use; each key once.
    laterPageValues: z
      .array(LaterPageValue)
      .max(50)
      .refine((values) => new Set(values.map((v) => v.key)).size === values.length, {
        message: "duplicate key",
      }),
  })
  .strict();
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

// SHA-256 (hex) of a page's field list (item 5): per field in page order its locator, kind,
// required flag, label, options and max length, plus the form's action host and method. A page
// whose list hashes differently at submit time is a changed form.
export function fieldListSha256(page: GenericFormPage): string {
  return createHash("sha256").update(canonicalJson(page)).digest("hex");
}

// SHA-256 (hex) of the generic package's canonical JSON: what Paul approves and what the gateway
// will present to verifyApproval. It covers the apply URL, the first page's field list hash, the
// map with its resolved values and the later-page values.
export function genericPackageSha256(pkg: GenericApplicationPackage): string {
  return createHash("sha256").update(canonicalJson(pkg)).digest("hex");
}
