import type { ContactKeyField } from "./generic-package.js";

// Which contact detail a form field asks for, by its whole label (moved from packages/pipeline,
// NS-407): the general filler's producer picks by it, and the Gate reads a label by the same rule
// before a package built only from Paul's details goes out with no tap (ADR-0050).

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
  fullName: ["name", "full name", "full legal name"],
  email: [
    "email",
    "e-mail",
    "email address",
    "e-mail address",
    "confirm email",
    "confirm email address",
    "confirm e-mail",
    "confirm e-mail address",
    "re-enter email address",
    "re-enter e-mail address",
  ],
  phone: [
    "phone",
    "phone number",
    "primary phone",
    "primary phone number",
    "contact number",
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
  const text = plain(label);
  // "Preferred name", "Preferred first name": a name Paul goes by (a preferred email is still his).
  if (marksOff(label).startsWith("preferred ") && NAME_FIELDS.has(fieldOfText(text))) return null;
  return fieldOfText(text);
}
