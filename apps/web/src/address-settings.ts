import { z } from "zod";

// "Your postal address" on Settings (NS-391, Paul's decision 5 on #817): the address as the API
// answers it, the body the page sends, and every answer in plain words. The API checks each
// value with `setAddress`; nothing here decides what is valid.

const Address = z.object({
  country: z.string(),
  addressLine1: z.string(),
  addressLine2: z.string().nullable(),
  city: z.string(),
  region: z.string(),
  postalCode: z.string(),
  county: z.string().nullable(),
});
export const AddressBody = z.object({ address: Address.nullable() });
export type Address = z.infer<typeof Address>;

export type AddressForm = {
  country: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  region: string;
  postalCode: string;
  county: string;
};

// The form as it starts: the saved address, or empty boxes before one is saved.
export function initialAddressForm(address: Address | null): AddressForm {
  return {
    country: address?.country ?? "",
    addressLine1: address?.addressLine1 ?? "",
    addressLine2: address?.addressLine2 ?? "",
    city: address?.city ?? "",
    region: address?.region ?? "",
    postalCode: address?.postalCode ?? "",
    county: address?.county ?? "",
  };
}

// The POST body: an empty second line or county box means none.
export function addressBody(form: AddressForm): string {
  const orNull = (v: string) => (v.trim() === "" ? null : v.trim());
  return JSON.stringify({
    country: form.country,
    addressLine1: form.addressLine1,
    addressLine2: orNull(form.addressLine2),
    city: form.city,
    region: form.region,
    postalCode: form.postalCode,
    county: orNull(form.county),
  });
}

// What to fix for each field the API refused, in the page's own words.
const FIX: Record<string, string> = {
  country: "Your country needs 1 to 100 characters, on one line.",
  addressLine1: "Your street needs 1 to 200 characters, on one line.",
  addressLine2: "The second line can be up to 200 characters, on one line, or left empty.",
  city: "Your city needs 1 to 100 characters, on one line.",
  region: "Your state needs 1 to 100 characters, on one line.",
  postalCode: "Your ZIP code needs 1 to 20 characters, on one line.",
  county: "Your county can be up to 100 characters, on one line, or left empty.",
};

// The fields the API named in its refusal (`invalid:city,postalCode`), each as a sentence. An
// unknown name is left out, never shown raw.
export function addressFixLines(error: unknown): string[] {
  if (typeof error !== "string" || !error.startsWith("invalid:")) return [];
  return error
    .slice("invalid:".length)
    .split(",")
    .flatMap((field) => (Object.hasOwn(FIX, field) ? [FIX[field] as string] : []));
}

// What the page says after Save, from the API's status, `saved` flag and refusal.
export function addressSaveWords(status: number, saved: boolean | null, error: unknown): string[] {
  if (status === 200) {
    return [saved ? "Saved. Forms that ask for it will use this address." : "Already saved."];
  }
  if (status === 400) {
    const fixes = addressFixLines(error);
    return fixes.length > 0 ? ["Not saved:", ...fixes] : ["Not saved: check each box."];
  }
  if (status === 401) return ["Not saved: sign in again."];
  return ["Not saved. Try again in a moment."];
}
