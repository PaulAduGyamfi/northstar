import { z } from "zod";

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
