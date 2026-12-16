import { z } from "zod";
import { profileLabel } from "./profile-label.js";
import { isDisguisedLabel } from "./question-reuse.js";

// Paul's postal address (NS-391, Paul's decision 5 on #817): Oracle Recruiting Cloud's form
// requires one in its first section, and Northstar stored none. Kept apart from his contact
// details (`ContactDetails`), so every application package and its hash stay as they are; only a
// producer that needs the address reads it. These are Paul's personal data: never in an event,
// span, log or error.

// Control characters, line and paragraph separators and invisible format characters (bidi
// overrides, zero-width spaces): none belongs on a form.
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cf}]/u;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !HIDDEN.test(v), { message: "hidden character" });

export const PostalAddress = z
  .object({
    // As the forms' lists name it ("United States").
    country: text(100),
    addressLine1: text(200),
    addressLine2: text(200).nullable(),
    city: text(100),
    // The state or region as the forms show it (the recorded form shows a state's postal code).
    region: text(100),
    postalCode: text(20),
    // Some forms ask for the county; null when Paul gives none.
    county: text(100).nullable(),
  })
  .strict();
export type PostalAddress = z.infer<typeof PostalAddress>;

export const POSTAL_ADDRESS_FIELDS = [
  "country",
  "addressLine1",
  "addressLine2",
  "city",
  "region",
  "postalCode",
  "county",
] as const;
export type PostalAddressField = (typeof POSTAL_ADDRESS_FIELDS)[number];

const POSTAL_LABELS: ReadonlyMap<string, PostalAddressField> = new Map([
  ["street address", "addressLine1"],
  ["address 1", "addressLine1"],
  ["street address 1", "addressLine1"],
  ["address line 1", "addressLine1"],
  ["street address line 1", "addressLine1"],
  ["address 2", "addressLine2"],
  ["street address 2", "addressLine2"],
  ["address line 2", "addressLine2"],
  ["street address line 2", "addressLine2"],
  ["city", "city"],
  ["city/town", "city"],
  ["town/city", "city"],
  ["state", "region"],
  ["province", "region"],
  ["state/province", "region"],
  ["province/state", "region"],
  ["state/region", "region"],
  ["state or province", "region"],
  ["state/province/region", "region"],
  ["postal code", "postalCode"],
  ["postal/zip code", "postalCode"],
  ["postal code/zip code", "postalCode"],
  ["zip code/postal code", "postalCode"],
  ["postcode", "postalCode"],
  ["zip", "postalCode"],
  ["zip code", "postalCode"],
  ["zip/postal code", "postalCode"],
  ["country", "country"],
  ["country/region", "country"],
  ["county", "county"],
]);

// Only whole labels name an address part. A qualified address (such as a referrer's) never matches.
export function postalAddressFieldOf(label: string): PostalAddressField | null {
  return POSTAL_LABELS.get(profileLabel(label)) ?? null;
}

// Only a fixed list of state/province or country choices, never a multi-select or
// a lookup box. The mapper and Gate independently compute the same unique index.
// A width variant counts as a duplicate, but cannot be selected on its own.
export function postalAddressOption(
  field: PostalAddressField,
  value: string,
  kind: string | null,
  options: readonly string[],
): number | null {
  if (
    (field !== "country" && field !== "region") ||
    (kind !== "select" && kind !== "radio_group" && kind !== "combobox") ||
    options.some(isDisguisedLabel)
  )
    return null;
  const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const wanted = plain(value.normalize("NFKC"));
  const hits = options.flatMap((option, i) =>
    plain(option.normalize("NFKC")) === wanted ? [i] : [],
  );
  const [index] = hits;
  if (!wanted || hits.length !== 1 || index === undefined) return null;
  const option = options[index];
  return option !== undefined && plain(option) === plain(value) ? index : null;
}
