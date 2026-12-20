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

// Region names and their two-letter codes, as Lever writes them after a city (NS-495): the US
// states, DC and Puerto Rico (country USA), and Canada's provinces and territories (country CAN).
const REGIONS: Record<string, { code: string; country: "usa" | "can" }> = Object.fromEntries([
  ...(
    [
      ["alabama", "al"],
      ["alaska", "ak"],
      ["arizona", "az"],
      ["arkansas", "ar"],
      ["california", "ca"],
      ["colorado", "co"],
      ["connecticut", "ct"],
      ["delaware", "de"],
      ["district of columbia", "dc"],
      ["florida", "fl"],
      ["georgia", "ga"],
      ["hawaii", "hi"],
      ["idaho", "id"],
      ["illinois", "il"],
      ["indiana", "in"],
      ["iowa", "ia"],
      ["kansas", "ks"],
      ["kentucky", "ky"],
      ["louisiana", "la"],
      ["maine", "me"],
      ["maryland", "md"],
      ["massachusetts", "ma"],
      ["michigan", "mi"],
      ["minnesota", "mn"],
      ["mississippi", "ms"],
      ["missouri", "mo"],
      ["montana", "mt"],
      ["nebraska", "ne"],
      ["nevada", "nv"],
      ["new hampshire", "nh"],
      ["new jersey", "nj"],
      ["new mexico", "nm"],
      ["new york", "ny"],
      ["north carolina", "nc"],
      ["north dakota", "nd"],
      ["ohio", "oh"],
      ["oklahoma", "ok"],
      ["oregon", "or"],
      ["pennsylvania", "pa"],
      ["puerto rico", "pr"],
      ["rhode island", "ri"],
      ["south carolina", "sc"],
      ["south dakota", "sd"],
      ["tennessee", "tn"],
      ["texas", "tx"],
      ["utah", "ut"],
      ["vermont", "vt"],
      ["virginia", "va"],
      ["washington", "wa"],
      ["west virginia", "wv"],
      ["wisconsin", "wi"],
      ["wyoming", "wy"],
    ] as const
  ).map(([name, code]) => [name, { code, country: "usa" as const }]),
  ...(
    [
      ["alberta", "ab"],
      ["british columbia", "bc"],
      ["manitoba", "mb"],
      ["new brunswick", "nb"],
      ["newfoundland and labrador", "nl"],
      ["northwest territories", "nt"],
      ["nova scotia", "ns"],
      ["nunavut", "nu"],
      ["ontario", "on"],
      ["prince edward island", "pe"],
      ["quebec", "qc"],
      ["saskatchewan", "sk"],
      ["yukon", "yt"],
    ] as const
  ).map(([name, code]) => [name, { code, country: "can" as const }]),
]);
// The ways a person writes those two countries, and Lever's three-letter code for each. Anything
// else ("U.S" with no last dot) gives no spelling, so the pick stops rather than guesses.
const COUNTRIES: Record<string, "usa" | "can"> = {
  "united states": "usa",
  "united states of america": "usa",
  usa: "usa",
  us: "usa",
  "u.s.": "usa",
  "u.s.a.": "usa",
  canada: "can",
  can: "can",
};

// Lever's own spellings of an approved "City, Region[, Country]" (NS-495): "Springfield, Ohio"
// is "springfield, oh, usa" or "springfield, ohio, oh, usa", as Lever's suggestions write it. A
// place whose second part isn't a known region (by name or code), or whose country isn't that
// region's, has none: it is matched only by its own words (isApprovedPlace). Closest first.
export function leverPlaceForms(approved: string): string[] {
  const norm = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const parts = norm(approved)
    .split(",")
    .map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => p === "")) return [];
  const [city, region, country] = parts as [string, string, string | undefined];
  const named = REGIONS[region];
  let place: readonly [string, { code: string; country: "usa" | "can" }] | undefined;
  if (named) place = [region, named];
  else place = Object.entries(REGIONS).find(([, r]) => r.code === region);
  if (place === undefined) return [];
  const [name, { code, country: home }] = place;
  if (country !== undefined && COUNTRIES[country] !== home) return [];
  return [`${city}, ${code}, ${home}`, `${city}, ${name}, ${code}, ${home}`];
}

// The ways a place lookup writes a country after a city and region (NS-599): its name, its
// long name, and its codes.
const COUNTRY_WORDS: Record<"usa" | "can", readonly string[]> = {
  usa: ["united states", "usa", "us"],
  can: ["canada", "can"],
};

// US and Canadian region codes that are also a country's ISO 3166 two-letter code, and the one
// region name that is also a country's (NS-599).
const COUNTRY_LIKE_REGIONS = new Set([
  "al",
  "ar",
  "az",
  "ca",
  "co",
  "de",
  "ga",
  "id",
  "il",
  "in",
  "ky",
  "la",
  "ma",
  "md",
  "me",
  "mn",
  "mo",
  "ms",
  "mt",
  "nc",
  "ne",
  "nl",
  "nu",
  "pa",
  "pe",
  "sc",
  "sd",
  "sk",
  "tn",
  "va",
  "yt",
  "georgia",
]);

// Every spelling of the same "City, Region[, Country]" place (NS-599): Lever's two first (NS-495),
// then the region by name or code followed by the country by name or code ("springfield, ohio,
// united states", as Ashby writes it). Each names the same city, the same region and that
// region's country, and always the country: a city and region alone could be another country's.
// None where `leverPlaceForms` gives none, so a city alone or an unknown region matches only its
// own words. A spelling is matched by equal words only, never by containment.
export function placeSpellings(approved: string): string[] {
  const lever = leverPlaceForms(approved);
  if (lever.length === 0) return [];
  // Saved without its country, a region that is also a country's two-letter code ("Richmond, CA"
  // may be Canada) or name ("Tbilisi, Georgia") could be another place: its own words only
  // (security review). Lever keeps NS-495's two spellings for it (`leverSpellings`).
  const parts = approved
    .normalize("NFKC")
    .toLowerCase()
    .split(",")
    .map((p) => p.trim());
  if (parts.length === 2 && COUNTRY_LIKE_REGIONS.has(parts[1] as string)) return [];
  // Lever's first spelling is "city, code, ccc"; its second "city, name, code, ccc".
  const [first, second] = lever as [string, string];
  const [city, code, ccc] = first.split(", ") as [string, string, "usa" | "can"];
  const name = second.split(", ")[1] as string;
  const rest = COUNTRY_WORDS[ccc].flatMap((country) => [
    `${city}, ${name}, ${country}`,
    `${city}, ${code}, ${country}`,
  ]);
  return [...new Set([...lever, ...rest])];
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

// The one suggestion to press for `value` (or, when no row has its words, for Lever's spellings
// of it in `forms`, closest first, NS-495): `wait` while the form shows no suggestion yet; `match`
// with the row's place among the shown rows when exactly one row is the approved place; else why
// not: `none`, `several`, or `bad` (the row is or sits in something else that could be pressed).
// It clicks nothing, never picks the first row on its own, and never presses a key.
export function leverPickPlace(
  arg: { index: number; value: string; forms?: string[] },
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
  let same = rows.filter((r) => approved(arg.value, words(r)));
  // None by the approved words: Lever's own spellings of the place (NS-495), the closest one that
  // any row has. Those rows are all the same city, region and country, but two rows with that one
  // spelling are still two choices.
  const forms = arg.forms ?? [];
  if (same.length === 0) {
    for (const spelling of forms) {
      same = rows.filter((r) => norm(words(r)) === spelling);
      if (same.length > 0) break;
    }
  }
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

// Whether the pick took: the box shows a place that is the approved one (its words, or one of
// Lever's spellings of it in `forms`, NS-495), the hidden field names
// that same place, and no suggestion is shown any more. Typed words alone never pass: they leave
// the hidden field empty. Returns the place as written, else null.
export function leverPlaceSettled(
  arg: { index: number; value: string; forms?: string[] },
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
  if (!approved(arg.value, shown) && !(arg.forms ?? []).includes(norm(shown))) return null;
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

// The spellings Lever's picker tries (NS-495, NS-599): its own two always, then the same place's
// others where `placeSpellings` gives them.
export function leverSpellings(approved: string): string[] {
  return [...new Set([...leverPlaceForms(approved), ...placeSpellings(approved)])];
}
