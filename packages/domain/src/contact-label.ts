import type { ContactKeyField } from "./generic-package.js";
import { profileLabel } from "./profile-label.js";

// Which contact detail a form field asks for, by its whole label (moved from packages/pipeline,
// NS-407): the general filler's producer picks by it, and the Gate reads a label by the same rule
// before a package built only from Paul's details goes out with no tap (ADR-0050).

// Contact fields by their whole label, never by a word inside it: "Referrer's email" or "Hiring
// manager's phone" is not Paul's. A label not listed here is no contact field.
const CONTACT_LABELS: Record<ContactKeyField, readonly string[]> = {
  firstName: [
    "first name",
    "given name",
    "given name(s)",
    "forename",
    "first name (given name)",
    "given name (first name)",
    "first name/given name",
    "first name (legal)",
  ],
  lastName: [
    "last name",
    "surname",
    "family name",
    "last name (surname)",
    "last name (family name)",
    "family name (last name)",
    "last name/surname",
    "surname/last name",
    "last name (legal)",
  ],
  // Paul's first and last name joined (NS-401): Ashby's one "Name" box. "Your name" and "Legal
  // name" read as "name"; a preferred name is a nickname, so it never takes this (below).
  fullName: [
    "name",
    "full name",
    "full legal name",
    "full name (first and last)",
    "first and last name",
  ],
  email: [
    "email",
    "email address",
    "personal email",
    "personal email address",
    "primary email",
    "primary email address",
    "contact email",
    "contact email address",
    "email confirmation",
    "email address (confirm)",
    "confirm email",
    "confirm email address",
    "confirm your email",
    "confirm your email address",
    "re-enter email",
    "re-enter email address",
    "reenter email",
    "reenter email address",
  ],
  phone: [
    "phone",
    "phone number",
    "primary phone",
    "primary phone number",
    "contact number",
    "contact phone",
    "contact phone number",
    "best phone number",
    "best contact number",
    "phone number (mobile)",
    "phone (mobile)",
    "phone number (cell)",
    "mobile",
    "mobile phone",
    "mobile number",
    "mobile phone number",
    "telephone",
    "telephone number",
    "cellphone",
    "cellphone number",
    "cell phone",
    "cell phone number",
    "cell number",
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
export function contactFieldOf(label: string): keyof typeof CONTACT_LABELS | null {
  const text = profileLabel(label)
    .replace(/^(?:applicant|candidate)(?:'s)? /, "")
    .replace(/\be-mail\b/, "email");
  // "Preferred name", "Preferred first name": a name Paul goes by (a preferred email is still his).
  const field = fieldOfText(text.replace(/^(legal|preferred) /, ""));
  return text.startsWith("preferred ") && NAME_FIELDS.has(field) ? null : field;
}
