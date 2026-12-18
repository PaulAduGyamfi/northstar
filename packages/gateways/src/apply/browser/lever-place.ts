// Lever's "Current location" box (NS-494): a place lookup, not a text box. Typed words alone don't
// stay: the page clears the box when it loses focus unless one of its own suggestions was picked,
// and a pick writes the place as Lever names it ("Austin, TX, USA") into the box and into a hidden
// `selectedLocation` field. These in-page helpers find that box, the one suggestion that is the
// approved place, and whether the pick took. Each runs in the page, so each is self-contained (it
// keeps its own copy of the match rule), and clicks nothing: the driver presses the row.

type PlaceNode = {
  tagName: string;
  textContent: string | null;
  // The words a person sees (absent in tests' stand-in DOM, where textContent stands in).
  innerText?: string;
  value?: string;
  // Null when the element isn't shown (a closed list); absent in tests' stand-in DOM.
  offsetParent?: unknown;
  getAttribute(name: string): string | null;
  closest?(selector: string): PlaceNode | null;
  contains?(other: PlaceNode): boolean;
  querySelectorAll?(selector: string): ArrayLike<PlaceNode>;
};
type PlaceForm = {
  elements: ArrayLike<PlaceNode>;
  querySelectorAll?(selector: string): ArrayLike<PlaceNode>;
};
type PlaceDoc = { forms: ArrayLike<PlaceForm> };

// Whether a suggestion's words are the approved place (NS-494): the same words (spacing and case
// aside, look-alike forms folded), or those words followed by Lever's three-letter country code
// ("Austin, TX" → "Austin, TX, USA"). Never containment, a prefix of other words or another place
// that merely starts the same: "Location, WV, USA" is not "Location, GA". The in-page helpers keep
// their own copy, since they run from their own source.
export function isApprovedPlace(approved: string, words: string): boolean {
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(approved);
  if (want === "") return false;
  const got = norm(words);
  if (got === want) return true;
  const coded = /^(.*), ([a-z]{3})$/.exec(got);
  return coded !== null && coded[1] === want;
}

// Whether form `index` holds Lever's place box: exactly one text input named `location` with the
// `location-input` class, and exactly one hidden `selectedLocation` field beside it.
export function leverPlaceBox(arg: { index: number }, d?: PlaceDoc): boolean {
  const doc = d ?? (globalThis as unknown as { document: PlaceDoc }).document;
  const form = doc.forms[arg.index];
  if (!form) return false;
  const els = Array.from(form.elements);
  const boxes = els.filter(
    (e) =>
      e.tagName.toLowerCase() === "input" &&
      e.getAttribute("name") === "location" &&
      (e.getAttribute("type") ?? "text").toLowerCase() === "text" &&
      (e.getAttribute("class") ?? "").split(/\s+/).includes("location-input"),
  );
  const hidden = els.filter(
    (e) =>
      e.tagName.toLowerCase() === "input" &&
      e.getAttribute("name") === "selectedLocation" &&
      (e.getAttribute("type") ?? "").toLowerCase() === "hidden",
  );
  return boxes.length === 1 && hidden.length === 1;
}

// The one suggestion to press for `value`: `wait` while the form shows no suggestion yet; `match`
// with the row's place among the shown rows when exactly one row is the approved place; else why
// not: `none`, `several`, or `bad` (the row is or sits in something else that could be pressed).
// It clicks nothing, never picks the first row on its own, and never presses a key.
export function leverPickPlace(
  arg: { index: number; value: string },
  d?: PlaceDoc,
):
  | { state: "wait" | "none" | "several" | "bad" }
  | { state: "match"; index: number; count: number } {
  const doc = d ?? (globalThis as unknown as { document: PlaceDoc }).document;
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const approved = (want: string, words: string) => {
    const w = norm(want);
    const g = norm(words);
    if (w === "") return false;
    if (g === w) return true;
    const coded = /^(.*), ([a-z]{3})$/.exec(g);
    return coded !== null && coded[1] === w;
  };
  const form = doc.forms[arg.index];
  if (!form?.querySelectorAll) return { state: "bad" };
  // Every row in document order (the driver finds the row by its place in exactly this list), of
  // which only the ones a person sees are a choice: a closed list's rows are none.
  const all = Array.from(form.querySelectorAll(".dropdown-location"));
  const rows = all.filter((r) => r.offsetParent !== null);
  if (rows.length === 0) return { state: "wait" };
  // biome-ignore lint/performance/useDomNodeTextContent: the words a person sees are what must equal the place; textContent keeps hidden text.
  const words = (r: PlaceNode) => r.innerText ?? r.textContent ?? "";
  const same = rows.filter((r) => approved(arg.value, words(r)));
  if (same.length === 0) return { state: "none" };
  if (same.length > 1) return { state: "several" };
  const pick = same[0] as PlaceNode;
  // A plain row: nothing pressable around it or inside it. Lever wraps each question in a label;
  // only the location question's own label (the one holding the box) may hold the row.
  const box = Array.from(form.elements).find(
    (e) => e.tagName.toLowerCase() === "input" && e.getAttribute("name") === "location",
  );
  const plain = ["div", "li", "span"].includes(pick.tagName.toLowerCase());
  const wrapped = pick.closest?.("button, a, select, textarea") ?? null;
  const label = pick.closest?.("label") ?? null;
  const foreignLabel = label !== null && (box === undefined || label.contains?.(box) !== true);
  const inside = pick.querySelectorAll?.("button, a, label, input, select, textarea").length ?? 0;
  if (!plain || wrapped !== null || foreignLabel || inside > 0) return { state: "bad" };
  return { state: "match", index: all.indexOf(pick), count: all.length };
}

// Whether the pick took: the box shows a place that is the approved one, the hidden field names
// that same place, and no suggestion is shown any more. Typed words alone never pass: they leave
// the hidden field empty. Returns the place as written, else null.
export function leverPlaceSettled(
  arg: { index: number; value: string },
  d?: PlaceDoc,
): string | null {
  const doc = d ?? (globalThis as unknown as { document: PlaceDoc }).document;
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const approved = (want: string, words: string) => {
    const w = norm(want);
    const g = norm(words);
    if (w === "") return false;
    if (g === w) return true;
    const coded = /^(.*), ([a-z]{3})$/.exec(g);
    return coded !== null && coded[1] === w;
  };
  const form = doc.forms[arg.index];
  if (!form) return null;
  const els = Array.from(form.elements);
  const box = els.find(
    (e) => e.tagName.toLowerCase() === "input" && e.getAttribute("name") === "location",
  );
  const hidden = els.find(
    (e) => e.tagName.toLowerCase() === "input" && e.getAttribute("name") === "selectedLocation",
  );
  const shown = box?.value ?? "";
  if (!approved(arg.value, shown)) return null;
  let named: unknown = null;
  try {
    named = (JSON.parse(hidden?.value ?? "") as { name?: unknown }).name;
  } catch {
    return null;
  }
  if (typeof named !== "string" || norm(named) !== norm(shown)) return null;
  const open = form.querySelectorAll
    ? Array.from(form.querySelectorAll(".dropdown-location")).filter((r) => r.offsetParent !== null)
    : [];
  return open.length === 0 ? shown : null;
}
