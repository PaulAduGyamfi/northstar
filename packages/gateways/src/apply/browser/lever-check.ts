// NS-569: after the press on a hosted Lever form, whether Lever's invisible check answered.
// Lever's page script puts the check's answer in one hidden field before it clicks the hidden
// submit (read from its public page script, 2026-12-19). Only whether that field holds anything
// leaves the page: never the answer itself.

// Runs in the page, self-contained. True when the field holds an answer, false when it is empty,
// null when the page has no such field. `doc` is the tests' stand-in document; the page passes none.
export function leverCheckAnswered(_arg: null, doc?: unknown): boolean | null {
  type Doc = { getElementById?: (id: string) => { value?: unknown } | null };
  const d = (doc ?? (globalThis as unknown as { document: Doc }).document) as Doc;
  if (typeof d.getElementById !== "function") return null;
  const field = d.getElementById("hcaptchaResponseInput");
  if (!field || typeof field.value !== "string") return null;
  return field.value !== "";
}

// The page's answer checked by plain code: anything but a boolean is "unread".
export function checkAnswered(read: unknown): boolean | "unread" {
  return typeof read === "boolean" ? read : "unread";
}
