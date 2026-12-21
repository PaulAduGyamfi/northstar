// Greenhouse's emailed security code (Paul's decision, 2026-12-20: Northstar enters it itself).
//
// When Greenhouse's own check doesn't pass a submit, its form page answers by emailing the
// applicant an 8-character code and drawing eight one-character boxes; the same Submit, pressed
// once more with the code, sends the application. The shape below is the form page's own script,
// read on 2026-12-20: a `fieldset#email-verification` holding inputs `security-input-0` …
// `security-input-7`, each a one-character text box. Change it only from a new reading of that
// page, never from a guess.
//
// The code proves the applicant's mailbox, which Northstar reads with Paul's own read-only grant,
// through the verification port alone. It is never logged, stored or put in a span, event or
// error: it stays a `HeldSecret` until the one place it is typed. No puzzle is solved and nothing
// about the browser is hidden; a code that doesn't arrive, isn't one clean 8-character code, or is
// refused ends as the same handoff as before, and Submit is never pressed a third time.

export const CODE_BOXES = 8;
export const CODE_FIELDSET = "fieldset#email-verification";
export const codeBox = (i: number): string => `input#security-input-${i}`;

// A code Greenhouse's boxes take: exactly eight letters or digits.
export function isBoxCode(code: string): boolean {
  return /^[A-Za-z0-9]{8}$/.test(code);
}

type CodeElement = {
  tagName: string;
  getAttribute(name: string): string | null;
  value?: string;
  getElementsByTagName?(tag: string): ArrayLike<CodeElement>;
};
type CodeDoc = { getElementsByTagName(tag: string): ArrayLike<CodeElement> };

// Runs in the page: how many of the eight code boxes hold a character, or -1 when the page doesn't
// show exactly the recorded step (one such fieldset in the whole page, exactly eight inputs in it,
// each one of the recorded ids once in the page, each a one-character text box). Never a value.
export function codeStepFilled(_arg: null, d?: CodeDoc): number {
  const doc = d ?? (globalThis as unknown as { document: CodeDoc }).document;
  const all = Array.from(doc.getElementsByTagName("*"));
  const sets = all.filter(
    (e) => e.tagName.toLowerCase() === "fieldset" && e.getAttribute("id") === "email-verification",
  );
  const set = sets.length === 1 ? sets[0] : undefined;
  if (!set?.getElementsByTagName) return -1;
  const inside = Array.from(set.getElementsByTagName("input"));
  if (inside.length !== 8) return -1;
  let filled = 0;
  for (let i = 0; i < 8; i++) {
    const id = `security-input-${i}`;
    const box = inside[i];
    if (
      !box ||
      box.getAttribute("id") !== id ||
      all.filter((e) => e.getAttribute("id") === id).length !== 1 ||
      (box.getAttribute("type") ?? "text").toLowerCase() !== "text" ||
      box.getAttribute("maxlength") !== "1"
    )
      return -1;
    const value = box.value ?? "";
    if (value.length > 1) return -1;
    if (value.length === 1) filled++;
  }
  return filled;
}

// Runs in the page: whether anything of the code step is there at all (the fieldset, or any box by
// its id), in whatever shape. Asked before a picture is kept once a code was typed: looser than
// `codeStepFilled` on purpose, since a page that changed shape may still show the code.
export function codeStepShown(_arg: null, d?: CodeDoc): boolean {
  const doc = d ?? (globalThis as unknown as { document: CodeDoc }).document;
  return Array.from(doc.getElementsByTagName("*")).some((e) => {
    const id = e.getAttribute("id") ?? "";
    return id === "email-verification" || id.startsWith("security-input-");
  });
}
