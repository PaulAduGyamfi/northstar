// The browser's own check of a form, asked before a press (NS-565). Lever's script sends its form
// by clicking a hidden submit button, so a field the browser finds not valid stops the send with
// nothing a headless run can see. Only fixed codes leave the page: never a name, label or value.

// The kinds of control and the reasons the browser gives, as it names them.
const KINDS = [
  "text",
  "email",
  "tel",
  "url",
  "number",
  "date",
  "checkbox",
  "radio",
  "file",
  "select",
  "textarea",
] as const;
const REASONS = [
  "valueMissing",
  "typeMismatch",
  "patternMismatch",
  "tooLong",
  "tooShort",
  "rangeUnderflow",
  "rangeOverflow",
  "stepMismatch",
  "badInput",
  "customError",
] as const;

// At most this many codes are kept: enough to say what is wrong, never a list of the form.
export const MAX_INVALID_CODES = 8;

// Runs in the page, self-contained: the form at `index` among the page's forms, in document order.
// Answers null when there is no such form, an empty list when the form skips its own check
// (`novalidate`) or passes it, else one `kind.reason` per field not valid.
// `doc` is the tests' stand-in document, as for the driver's other readers; the page passes none.
export function readInvalid(index: number, doc?: unknown): string[] | null {
  type Control = {
    tagName: string;
    type?: string;
    name?: string;
    checked?: boolean;
    willValidate?: boolean;
    validity?: Record<string, boolean>;
    closest?(selector: string): unknown;
  };
  // `document.forms`, as the driver's other readers use: the page's HTML forms, in document order.
  type Doc = { forms: ArrayLike<{ noValidate?: boolean; elements: ArrayLike<Control> }> };
  const document = (doc ?? (globalThis as unknown as { document: Doc }).document) as Doc;
  const form = document.forms[index];
  if (!form) return null;
  if (form.noValidate) return [];
  // The same names as REASONS above: this function is sent to the page, so it can't share them.
  const reasons = [
    "valueMissing",
    "typeMismatch",
    "patternMismatch",
    "tooLong",
    "tooShort",
    "rangeUnderflow",
    "rangeOverflow",
    "stepMismatch",
    "badInput",
    "customError",
  ];
  const controls = Array.from(form.elements);
  // Each control's own state is read, never `checkValidity()`: that fires events at the page.
  const found: string[] = [];
  for (const control of controls) {
    if (control.willValidate !== true || control.validity?.valid !== false) continue;
    const tag = control.tagName.toLowerCase();
    const kind = tag === "input" ? String(control.type) : tag;
    const validity = control.validity;
    // Lever marks every box of a required group `required`, and its script takes the mark off, at
    // the hidden submit's click, when one box of the group is ticked or the group sits in a hidden
    // section. Such a box would not stop the send, so it is not counted here.
    if (
      kind === "checkbox" &&
      validity.valueMissing === true &&
      (control.closest?.(".hidden") != null ||
        controls.some(
          (other) =>
            other.tagName.toLowerCase() === "input" &&
            other.type === "checkbox" &&
            other.name === control.name &&
            other.checked === true,
        ))
    )
      continue;
    found.push(`${kind}.${reasons.find((reason) => validity[reason] === true) ?? "other"}`);
  }
  return found;
}

// The page's answer, checked: null when it can't be trusted, else its distinct codes with any
// unknown kind or reason read as "other", sorted, at most MAX_INVALID_CODES.
export function invalidKinds(read: unknown): string[] | null {
  if (!Array.isArray(read)) return null;
  const codes = new Set<string>();
  for (const item of read) {
    if (typeof item !== "string") return null;
    const [kind, reason, ...rest] = item.split(".");
    if (rest.length > 0) return null;
    const known = (list: readonly string[], value: string | undefined) =>
      value !== undefined && list.includes(value) ? value : "other";
    codes.add(`${known(KINDS, kind)}.${known(REASONS, reason)}`);
  }
  return [...codes].sort().slice(0, MAX_INVALID_CODES);
}
