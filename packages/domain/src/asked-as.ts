import { createHash } from "node:crypto";

// The employer's question as an answer to it for one application is stored and compared again
// (NS-374 item 10): the label trimmed and cut to 1,000 characters (answer_draft.question's bound).
// Here so the producers and the Gate read a label the same way.
export function askedAs(label: string): string {
  // Whole code points, so a cut never leaves half a character (the stored question must equal it),
  // and at most 1,000 UTF-16 units, which is what the filing's own check counts.
  const points = Array.from(label.trim()).slice(0, 1000);
  while (points.join("").length > 1000) points.pop();
  return points.join("").trim();
}
// Preserve the identity of text answers already approved for one field and question.
export function fieldAnswerId(fieldName: string, question: string): string {
  const id = createHash("sha256").update(`${fieldName}\n${question}`).digest("hex");
  return `field-${id.slice(0, 16)}`;
}

// Greenhouse's driver picks by visible label. Reject ambiguous or hidden choices.
export function usableChoiceLabels(labels: readonly string[]): boolean {
  return (
    labels.length > 0 &&
    labels.every(
      (label) => label.length > 0 && label.trim() === label && !/[\p{Cc}\p{Cf}]/u.test(label),
    ) &&
    new Set(labels.map((label) => label.toLowerCase().replace(/\s+/g, " "))).size === labels.length
  );
}

// Greenhouse's checkbox groups have separate identities from text and
// single-choice answers. The complete ordered option list is part of consent.
export function greenhouseSelectionId(
  field: string,
  question: string,
  options: readonly string[],
): string {
  const hash = createHash("sha256")
    .update(JSON.stringify(["greenhouse-checkboxes", field, question, options]))
    .digest("hex");
  return `field-${hash.slice(0, 16)}`;
}

export function greenhouseCheckboxes(field: string, options: readonly string[]): boolean {
  return (
    /^question_\d+\[\]$/.test(field) &&
    usableChoiceLabels(options) &&
    options.length <= 50 &&
    options.every((x) => x.length <= 500 && !/[\p{Zl}\p{Zp}]/u.test(x))
  );
}

// The answer store holds text. One unambiguous visible label per line, in
// the posted order, permits no duplicates, untrusted labels or empty picks.
export function decodeGreenhouseSelection(
  options: readonly string[],
  text: string,
): string[] | null {
  if (!text || text.length > 5000 || !usableChoiceLabels(options) || options.length > 50)
    return null;
  const selected = new Set(text.split("\n"));
  const values = options.filter((option) => selected.has(option));
  if (values.some((x) => x.length > 500 || /[\p{Zl}\p{Zp}]/u.test(x))) return null;
  return values.join("\n") === text ? values : null;
}
