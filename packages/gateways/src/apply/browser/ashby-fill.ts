import type { GenericValue } from "./generic-browser.js";

// The general driver's in-page helpers for Ashby's form-less page (NS-373 slice 2b), the
// counterparts of `genericValueOf` and `genericChoose`, which walk a <form> Ashby doesn't have.
// Each runs in the page, self-contained like `collectAshbyPage` (a test runs it from its own
// source), and finds a locator the reader's way: every element in the page with that name, else
// with that id. A locator whose elements aren't all inside the one application container outside
// the survey answers `count: -1`, so nothing outside the approved page is ever read or chosen.

type AshbyNode = {
  tagName: string;
  textContent: string | null;
  value?: string;
  checked?: boolean;
  getAttribute(name: string): string | null;
  closest(selector: string): AshbyNode | null;
  contains(other: AshbyNode): boolean;
  querySelectorAll(selector: string): ArrayLike<AshbyNode>;
  click?(): void;
};
type AshbyDoc = { querySelectorAll(selector: string): ArrayLike<AshbyNode> };

// What the control holds now: a text field's value, the places of a group's checked members, or
// for a Yes/No pair the place of the one button pressed (0 Yes, 1 No).
export function ashbyValueOf(arg: { locator: string }, d?: AshbyDoc): GenericValue {
  const doc = d ?? (globalThis as unknown as { document: AshbyDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const apps = all(doc, ".ashby-application-form-container").filter(
    (c) => c.closest(".ashby-survey-form-container") === null,
  );
  const app = apps[0];
  if (apps.length !== 1 || !app) return { count: -1, text: null, chosen: [] };
  let found = all(doc, "[name]").filter((e) => e.getAttribute("name") === arg.locator);
  if (found.length === 0)
    found = all(doc, "[id]").filter((e) => e.getAttribute("id") === arg.locator);
  const first = found[0];
  if (!first) return { count: 0, text: null, chosen: [] };
  if (found.some((e) => !app.contains(e) || e.closest(".ashby-survey-form-container") !== null)) {
    return { count: -1, text: null, chosen: [] };
  }
  const type = (first.getAttribute("type") ?? "").toLowerCase();
  const box = first.closest(".ashby-application-form-input-yesno");
  // A box a script drew around more than the one question (the container, the survey) isn't it.
  if (
    box !== null &&
    (!app.contains(box) || box.closest(".ashby-survey-form-container") !== null)
  ) {
    return { count: -1, text: null, chosen: [] };
  }
  // A Yes/No pair: its one hidden checkbox names it, and its two buttons say which is pressed.
  // The checkbox is what the page sends, so a pressed button counts only when it agrees.
  if (box !== null && found.length === 1 && type === "checkbox") {
    const buttons = all(box, "button");
    const chosen: number[] = [];
    ["Yes", "No"].forEach((word, place) => {
      const same = buttons.filter((b) => (b.textContent ?? "").trim() === word);
      const agrees = place === 0 ? first.checked === true : first.checked !== true;
      if (same.length === 1 && same[0]?.getAttribute("aria-pressed") === "true" && agrees) {
        chosen.push(place);
      }
    });
    return { count: 1, text: null, chosen };
  }
  if (first.tagName.toLowerCase() === "input" && (type === "radio" || type === "checkbox")) {
    const chosen: number[] = [];
    for (let i = 0; i < found.length; i++) if (found[i]?.checked === true) chosen.push(i);
    return { count: found.length, text: null, chosen };
  }
  return {
    count: found.length,
    text: typeof first.value === "string" ? first.value : null,
    chosen: [],
  };
}

// Makes the option at `index` the chosen one, clicking so the page's own handlers see it: for a
// Yes/No pair the button with exactly that word in the checkbox's own box, for a radio or checkbox
// group the member at that place (a checkbox group keeps only that one ticked). Answers how many
// options the control has, or -1 when it isn't where the approved page had it; a control of
// another size than `expected` is not touched at all.
export function ashbyChoose(
  arg: { locator: string; index: number; expected: number },
  d?: AshbyDoc,
): number {
  const doc = d ?? (globalThis as unknown as { document: AshbyDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const apps = all(doc, ".ashby-application-form-container").filter(
    (c) => c.closest(".ashby-survey-form-container") === null,
  );
  const app = apps[0];
  if (apps.length !== 1 || !app) return -1;
  const members = all(doc, "[name]").filter((e) => e.getAttribute("name") === arg.locator);
  if (members.length === 0) return 0;
  if (members.some((e) => !app.contains(e) || e.closest(".ashby-survey-form-container") !== null)) {
    return -1;
  }
  const first = members[0] as AshbyNode;
  const box = first.closest(".ashby-application-form-input-yesno");
  if (
    box !== null &&
    (!app.contains(box) || box.closest(".ashby-survey-form-container") !== null)
  ) {
    return -1;
  }
  if (box !== null && members.length === 1) {
    if (arg.expected !== 2) return 2;
    const word = arg.index === 0 ? "Yes" : "No";
    const buttons = all(box, "button").filter((b) => (b.textContent ?? "").trim() === word);
    if (buttons.length !== 1) return -1;
    // Pressed already: a second press would undo it.
    if (buttons[0]?.getAttribute("aria-pressed") !== "true") buttons[0]?.click?.();
    return 2;
  }
  if (members.length !== arg.expected) return members.length;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m) continue;
    const want = i === arg.index;
    if (m.checked !== want && (want || m.getAttribute("type") === "checkbox")) m.click?.();
  }
  return members.length;
}
