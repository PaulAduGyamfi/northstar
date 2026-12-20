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
  // The words a person sees (absent in tests' stand-in DOM, where textContent stands in).
  innerText?: string;
  value?: string;
  checked?: boolean;
  getAttribute(name: string): string | null;
  closest(selector: string): AshbyNode | null;
  contains(other: AshbyNode): boolean;
  querySelectorAll(selector: string): ArrayLike<AshbyNode>;
  click?(): void;
};
type AshbyDoc = { querySelectorAll(selector: string): ArrayLike<AshbyNode> };

// Keep any visible invalid field in the existing local diagnostic screenshot. Return only a
// boolean to the worker, since field names and messages may contain personal information.
export function showAshbyValidation(_arg: null): boolean {
  type Node = {
    closest(selector: string): Node | null;
    querySelectorAll(selector: string): ArrayLike<Node>;
    getClientRects(): ArrayLike<unknown>;
    scrollIntoView(options: { block: string; behavior: string }): void;
  };
  const browser = globalThis as unknown as {
    document: Node;
    getComputedStyle(node: Node): { visibility: string; opacity: string };
  };
  const apps = Array.from(
    browser.document.querySelectorAll(".ashby-application-form-container"),
  ).filter((app) => app.closest(".ashby-survey-form-container") === null);
  if (apps.length !== 1) return false;
  const invalid = Array.from(
    apps[0]?.querySelectorAll(
      `input:invalid, select:invalid, textarea:invalid, [aria-invalid="true"]`,
    ) ?? [],
  ).find((control) => {
    const style = browser.getComputedStyle(control);
    return (
      control.getClientRects().length > 0 && style.visibility === "visible" && style.opacity !== "0"
    );
  });
  if (!invalid) return false;
  invalid.scrollIntoView({ block: "center", behavior: "instant" });
  return true;
}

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
  let found: AshbyNode[];
  if (arg.locator.startsWith("path:")) {
    // The location box (NS-401) has no name or id: its entry's field path names it, and the one
    // combobox input in that entry is the control.
    const path = arg.locator.slice("path:".length);
    const entries = all(doc, "[data-field-path]").filter(
      (e) => e.getAttribute("data-field-path") === path,
    );
    if (entries.length !== 1 || !entries[0])
      return { count: entries.length, text: null, chosen: [] };
    found = all(entries[0], "input").filter((e) => e.getAttribute("role") === "combobox");
    // A checkbox or radio question found by its path (NS-466, NS-532): its one fieldset's inputs.
    if (found.length === 0) {
      // Inlined: this function runs in the page from its own source.
      const boxes = (entry: AshbyNode): AshbyNode[] => {
        const kindOf = (f: AshbyNode): string | undefined =>
          ["checkbox", "radio"].find((kind) =>
            (f.getAttribute("class") ?? "")
              .split(/\s+/)
              .includes(`ashby-application-form-input-${kind}-group`),
          );
        const sets = Array.from(entry.querySelectorAll("fieldset")).filter((f) => kindOf(f));
        const set = sets[0];
        if (sets.length !== 1 || !set) return [];
        return Array.from(set.querySelectorAll("input")).filter(
          (e) => (e.getAttribute("type") ?? "").toLowerCase() === kindOf(set),
        );
      };
      found = boxes(entries[0]);
    }
  } else {
    found = all(doc, "[name]").filter((e) => e.getAttribute("name") === arg.locator);
    if (found.length === 0)
      found = all(doc, "[id]").filter((e) => e.getAttribute("id") === arg.locator);
  }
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
  arg: { locator: string; index: number | readonly number[]; expected: number },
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
  // A checkbox or radio question found by its path (NS-466, NS-532): its inputs by place in its
  // one fieldset.
  let members: AshbyNode[];
  if (arg.locator.startsWith("path:")) {
    const path = arg.locator.slice("path:".length);
    const entries = all(doc, "[data-field-path]").filter(
      (e) => e.getAttribute("data-field-path") === path,
    );
    if (entries.length !== 1 || !entries[0]) return -1;
    // Inlined: this function runs in the page from its own source.
    const boxes = (entry: AshbyNode): AshbyNode[] => {
      const kindOf = (f: AshbyNode): string | undefined =>
        ["checkbox", "radio"].find((kind) =>
          (f.getAttribute("class") ?? "")
            .split(/\s+/)
            .includes(`ashby-application-form-input-${kind}-group`),
        );
      const sets = Array.from(entry.querySelectorAll("fieldset")).filter((f) => kindOf(f));
      const set = sets[0];
      if (sets.length !== 1 || !set) return [];
      return Array.from(set.querySelectorAll("input")).filter(
        (e) => (e.getAttribute("type") ?? "").toLowerCase() === kindOf(set),
      );
    };
    members = boxes(entries[0]);
  } else {
    members = all(doc, "[name]").filter((e) => e.getAttribute("name") === arg.locator);
  }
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
    // Two buttons, one answer: never a list of places (NS-498).
    if (typeof arg.index !== "number") return -1;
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
    const want = typeof arg.index === "number" ? i === arg.index : arg.index.includes(i);
    if (m.checked !== want && (want || m.getAttribute("type") === "checkbox")) m.click?.();
  }
  return members.length;
}

// Spacing and case aside, in NFKC: how a typed place and a suggestion are compared. NFKC also
// folds look-alike forms of the same letters (fullwidth, ligatures), so a suggestion written that
// way still reads as the approved words; lookalike letters from other scripts never match. Exported for
// `holds`; the in-page helper below keeps its own copy, since it runs from its own source.
export function sameWords(a: string, b: string): boolean {
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  return norm(a) === norm(b);
}

// The location box's one exact suggestion (NS-401): `wait` while the list the box names has no
// option yet; `match` with the list's id and the row's place among its options when exactly one
// option's shown words equal `value` (spacing and case aside, never containment), or, when none
// does, exactly one equals the closest of `forms` any option has (NS-599: other spellings of the
// same place, `placeSpellings`); else why not:
// `none`, `several`, or `bad` (the box or its list isn't one plain element where the approved page
// had it, or the row sits in or holds something else that could be pressed). It clicks nothing:
// the driver presses that one row with a real pointer, never the first or highlighted row on its
// own, and never a key.
export function ashbyPickPlace(
  arg: { path: string; value: string; forms?: string[] },
  d?: AshbyDoc,
):
  | { state: "wait" | "none" | "several" | "bad" }
  | { state: "match"; listId: string; index: number } {
  const doc = d ?? (globalThis as unknown as { document: AshbyDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const apps = all(doc, ".ashby-application-form-container").filter(
    (c) => c.closest(".ashby-survey-form-container") === null,
  );
  const app = apps[0];
  if (apps.length !== 1 || !app) return { state: "bad" };
  const entries = all(doc, "[data-field-path]").filter(
    (e) => e.getAttribute("data-field-path") === arg.path,
  );
  const entry = entries[0];
  if (
    entries.length !== 1 ||
    !entry ||
    !app.contains(entry) ||
    entry.closest(".ashby-survey-form-container") !== null
  ) {
    return { state: "bad" };
  }
  const boxes = all(entry, "input").filter((e) => e.getAttribute("role") === "combobox");
  const box = boxes[0];
  if (boxes.length !== 1 || !box) return { state: "bad" };
  const listId = box.getAttribute("aria-controls");
  if (listId === null) return { state: "wait" };
  // An id the driver couldn't name in a selector is no list it can press in.
  if (!/^[A-Za-z0-9_:.-]{1,200}$/.test(listId)) return { state: "bad" };
  const lists = all(doc, "[id]").filter((e) => e.getAttribute("id") === listId);
  const list = lists[0];
  if (lists.length > 1) return { state: "bad" };
  if (!list) return { state: "wait" };
  if (list.getAttribute("role") !== "listbox") return { state: "bad" };
  const options = all(list, "[role='option']");
  if (options.length === 0) return { state: "wait" };
  // biome-ignore lint/performance/useDomNodeTextContent: the words a person sees are what must equal the place; textContent keeps hidden text.
  const words = (o: AshbyNode) => norm(o.innerText ?? o.textContent ?? "");
  let same = options.filter((o) => words(o) === norm(arg.value));
  // None with the approved words: the closest spelling of the same place any option has. Two
  // options with that one spelling are still two choices.
  for (const spelling of arg.forms ?? []) {
    if (same.length > 0) break;
    same = options.filter((o) => words(o) === spelling);
  }
  if (same.length === 0) return { state: "none" };
  if (same.length > 1) return { state: "several" };
  const pick = same[0] as AshbyNode;
  // A plain row: nothing pressable around it between it and the list, and no control inside.
  const plain = ["div", "li", "span"].includes(pick.tagName.toLowerCase());
  const wrapped = pick.closest("button, a, label, input, select, textarea, form");
  const inside = all(pick, "button, a, label, input, select, textarea").length > 0;
  if (!plain || wrapped !== null || inside) return { state: "bad" };
  return { state: "match", listId, index: options.indexOf(pick) };
}

// Whether the place took (NS-401): the box still holds the place's words (or, NS-599, one of its
// `forms`) and its list has closed, as it does once a suggestion is chosen. The typed words alone
// leave the list open, so they never pass for a pick.
export function ashbyPlaceSettled(
  arg: { path: string; value: string; listId: string; forms?: string[] },
  d?: AshbyDoc,
): boolean {
  const doc = d ?? (globalThis as unknown as { document: AshbyDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const entries = all(doc, "[data-field-path]").filter(
    (e) => e.getAttribute("data-field-path") === arg.path,
  );
  if (entries.length !== 1 || !entries[0]) return false;
  const boxes = all(entries[0], "input").filter((e) => e.getAttribute("role") === "combobox");
  const box = boxes[0];
  if (boxes.length !== 1 || !box || typeof box.value !== "string") return false;
  const held = norm(box.value);
  if (held !== norm(arg.value) && !(arg.forms ?? []).includes(held)) return false;
  // Closed: the list is gone, or holds no row any more. A box saying it is collapsed isn't
  // enough on its own, since a page can say so while its list still shows.
  const lists = all(doc, "[id]").filter((e) => e.getAttribute("id") === arg.listId);
  return lists.every((l) => all(l, "[role='option']").length === 0);
}

// Read in the page (self-contained: it runs in the browser): how many application forms are left,
// the one container outside Ashby's voluntary survey (which nests a container of its own), and how
// many of Ashby's submit buttons. Both 0 after a press means the form is gone (NS-401 slice 3).
export function ashbyFormsLeft(_arg?: null, d?: AshbyDoc): { forms: number; buttons: number } {
  const doc = d ?? (globalThis as unknown as { document: AshbyDoc }).document;
  const forms = Array.from(doc.querySelectorAll(".ashby-application-form-container")).filter(
    (c) => c.closest(".ashby-survey-form-container") === null,
  ).length;
  const buttons = Array.from(doc.querySelectorAll(".ashby-application-form-submit-button")).length;
  return { forms, buttons };
}
