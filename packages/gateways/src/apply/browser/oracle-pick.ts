// Oracle's `cx-select-input` comboboxes (NS-391 slice 3a): their open list is a `div` named by the
// input's `aria-controls`, and its choices are `role="row"` rows, not `role="option"`, so NS-316's
// `pickComboOption` doesn't read them (`specs/NS-391/recorded-oracle.md`). These helpers run in
// the page, self-contained like `collectOracleView` (a test runs each from its own source). Opening
// the list and typing to filter it are the driver's (slice 3c); these only read and click.
//
// Only an exact match is safe: the recorded country list, filtered by "United States", still held
// a longer name containing it. A row matches when its own words, or one of its cells' words, equal
// the value (spacing aside, case kept). Never containment.

type PickNode = {
  tagName: string;
  textContent: string | null;
  value?: string;
  classList: ArrayLike<string>;
  getAttribute(name: string): string | null;
  closest(selector: string): PickNode | null;
  contains(other: PickNode): boolean;
  querySelectorAll(selector: string): ArrayLike<PickNode>;
  click?(): void;
};
type PickDoc = { querySelectorAll(selector: string): ArrayLike<PickNode> };

// What a combobox shows: how many inputs carry its name in the content form (must be 1), how many
// elements carry its list's id in the page (must be 1), the list's rows' words (at most 200, each
// cut to 200 characters for showing) and the input's value.
export type OracleCombo = {
  inputs: number;
  lists: number;
  rows: string[];
  value: string | null;
};

export function oracleComboOf(arg: { locator: string }, d?: PickDoc): OracleCombo {
  const doc = d ?? (globalThis as unknown as { document: PickDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<PickNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const words = (e: PickNode): string => (e.textContent ?? "").replace(/\s+/g, " ").trim();
  const forms = all(doc, "form.apply-flow__content-form");
  const form = forms[0];
  if (forms.length !== 1 || !form) return { inputs: 0, lists: 0, rows: [], value: null };
  const inputs = all(form, "input[role='combobox']").filter(
    (e) =>
      e.getAttribute("name") === arg.locator && Array.from(e.classList).includes("cx-select-input"),
  );
  const input = inputs[0];
  if (inputs.length !== 1 || !input)
    return { inputs: inputs.length, lists: 0, rows: [], value: null };
  const listId = input.getAttribute("aria-controls") ?? "";
  const lists =
    listId === "" ? [] : all(doc, "[id]").filter((e) => e.getAttribute("id") === listId);
  const list = lists[0];
  const rows =
    lists.length === 1 && list
      ? all(list, "[role='row']")
          .slice(0, 200)
          .map((r) => words(r).slice(0, 200))
      : [];
  return {
    inputs: 1,
    lists: lists.length,
    rows,
    value: typeof input.value === "string" ? input.value : null,
  };
}

// Clicks the one row of the combobox's own open list whose words, or one of whose cells' words,
// are exactly `value`. Answers how many rows matched; it clicks only when exactly one did, and
// only a row inside the list whose id is that one element's alone in the page.
export function oracleChooseRow(arg: { locator: string; value: string }, d?: PickDoc): number {
  const doc = d ?? (globalThis as unknown as { document: PickDoc }).document;
  const all = (from: { querySelectorAll(s: string): ArrayLike<PickNode> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const words = (e: PickNode): string => (e.textContent ?? "").replace(/\s+/g, " ").trim();
  const want = arg.value.replace(/\s+/g, " ").trim();
  if (want === "") return 0;
  const forms = all(doc, "form.apply-flow__content-form");
  const form = forms[0];
  if (forms.length !== 1 || !form) return 0;
  const inputs = all(form, "input[role='combobox']").filter(
    (e) =>
      e.getAttribute("name") === arg.locator && Array.from(e.classList).includes("cx-select-input"),
  );
  const input = inputs[0];
  if (inputs.length !== 1 || !input) return 0;
  const listId = input.getAttribute("aria-controls") ?? "";
  if (listId === "") return 0;
  const lists = all(doc, "[id]").filter((e) => e.getAttribute("id") === listId);
  const list = lists[0];
  if (lists.length !== 1 || !list) return 0;
  const matches = all(list, "[role='row']").filter(
    (row) =>
      words(row) === want ||
      all(row, "[role='gridcell'], [role='cell'], td").some((cell) => words(cell) === want),
  );
  const row = matches[0];
  // A row that holds another control (a button, a link, an input) is never clicked: the click
  // could land on that instead.
  if (
    matches.length === 1 &&
    row &&
    all(row, "button, a, input, select, textarea, label").length === 0
  ) {
    row.click?.();
  } else if (matches.length === 1) {
    return -1;
  }
  return matches.length;
}
