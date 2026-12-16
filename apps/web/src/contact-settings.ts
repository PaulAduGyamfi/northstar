import { z } from "zod";

// "Your contact details" on Settings (NS-298 slice 1, APPLY-001): the details as the API answers
// them, the body the page sends, and every answer in plain words. The API checks each value with
// the same `setContact` as `profile contact set`; nothing here decides what is valid.

const Details = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
});
export const ContactBody = z.object({
  contact: Details.nullable(),
  suggestion: Details.partial().optional(),
});
export type Contact = z.infer<typeof Details>;

export type ContactForm = { firstName: string; lastName: string; email: string; phone: string };

// The form as it starts: the saved details, or empty boxes before any are saved.
export function initialForm(contact: Partial<Contact> | null): ContactForm {
  return {
    firstName: contact?.firstName ?? "",
    lastName: contact?.lastName ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
  };
}

// The POST body: an empty phone box means no phone.
export function contactBody(form: ContactForm): string {
  const phone = form.phone.trim();
  return JSON.stringify({
    firstName: form.firstName,
    lastName: form.lastName,
    email: form.email,
    phone: phone === "" ? null : phone,
  });
}

// What to fix for each field the API refused, in the page's own words.
const FIX: Record<string, string> = {
  firstName: "Your first name needs 1 to 100 characters, on one line.",
  lastName: "Your last name needs 1 to 100 characters, on one line.",
  email: "Your email needs to be one address, like name@example.com.",
  phone: "Your phone number can be up to 40 characters, on one line, or left empty.",
};

// The fields the API named in its refusal (`invalid:email,phone`), each as a sentence. An unknown
// name is left out, never shown raw.
export function fixLines(error: unknown): string[] {
  if (typeof error !== "string" || !error.startsWith("invalid:")) return [];
  return error
    .slice("invalid:".length)
    .split(",")
    .flatMap((field) => (Object.hasOwn(FIX, field) ? [FIX[field] as string] : []));
}

// What the page says after Save, from the API's status, `saved` flag and refusal.
export function saveWords(status: number, saved: boolean | null, error: unknown): string[] {
  if (status === 200) {
    return [saved ? "Saved. Applications will use these details." : "Already saved."];
  }
  if (status === 400) {
    const fixes = fixLines(error);
    return fixes.length > 0 ? ["Not saved:", ...fixes] : ["Not saved: check each box."];
  }
  if (status === 401) return ["Not saved: sign in again."];
  return ["Not saved. Try again in a moment."];
}
