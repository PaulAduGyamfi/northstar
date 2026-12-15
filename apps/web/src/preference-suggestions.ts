import { US_STATES, usPlace, worldPlace } from "./preference-geography";
import highlights from "./preference-highlights.json";

// Common choices work immediately. On first use the picker also loads the
// larger local catalog. Only the label becomes a saved preference.
export type PreferenceSuggestion = {
  value: string;
  detail: string;
  aliases?: string;
  region?: string;
  country?: string;
};

export const preferenceKey = (value: string): string =>
  value.trim().replace(/\s+/gu, " ").toLowerCase();

const aliases: Record<string, string> = highlights.aliases;
export const TITLE_SUGGESTIONS = indexCatalog(
  Object.entries(highlights.titles).flatMap(([detail, values]) =>
    values.map((value) => ({ value, detail, aliases: aliases[value] })),
  ),
);
export const LOCATION_SUGGESTIONS = indexCatalog([
  ...highlights.us.map(usPlace),
  ...highlights.world.map(worldPlace),
  ...Object.entries(US_STATES).map(([aliases, value]) => ({
    value,
    detail: aliases === "DC" || aliases === "PR" ? "Region" : "State",
    aliases,
  })),
  ...["Ontario", "Scotland"].map((value) => ({ value, detail: "Region" })),
  ...[
    "United States",
    "Canada",
    "United Kingdom",
    "Germany",
    "Ghana",
    "Nigeria",
    "India",
    "Australia",
  ].map((value) => ({ value, detail: "Country" })),
]);

export const preferenceItems = (value: string): string[] =>
  value.split("\n").filter((item) => item.trim() !== "");
export function preferenceProblem(value: string, selected: readonly string[]): string | null {
  if (!value.trim()) return "Type a choice first.";
  if (
    value.trim() === "-" ||
    [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
    value.trim().length > 100
  )
    return "Use up to 100 characters on one line.";
  if (
    selected.length >= 50 &&
    !selected.some((item) => preferenceKey(item) === preferenceKey(value))
  )
    return "You can add up to 50 choices.";
  return null;
}
export function addPreference(selected: readonly string[], value: string): string[] {
  return selected.some((item) => preferenceKey(item) === preferenceKey(value))
    ? [...selected]
    : [...selected, value.trim()];
}

// Normalize only search keys. Labels and custom values retain punctuation,
// accents, and compound names such as "New York, NY" when saved.
function searchText(value: string): string {
  const lower = value.toLowerCase();
  if (/^[a-z0-9 ]+$/.test(lower) && !/engineer|deploy|full |front |back |saint|\bft\b/.test(lower))
    return lower.trim();
  return lower
    .normalize("NFD")
    .replace(/[\p{M}.'’]/gu, "")
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim()
    .replace(/\bengineering\b/g, "engineer")
    .replace(/\bdeploy(?:ed|ment)\b/g, "deploy")
    .replace(/\b(full|front|back) (stack|end)\b/g, "$1$2")
    .replace(/\bsaint\b/g, "st")
    .replace(/\bft\b/g, "fort");
}

const stateNames = new Map(
  Object.entries(US_STATES).flatMap(
    ([code, state]) =>
      [
        [code.toLowerCase(), state],
        [state.toLowerCase(), state],
      ] as const,
  ),
);
const abbreviations = new Set(["ai", "ml", "rn", "hr", "it", "ui", "ux", "qa", "bi", "np"]);

function indexCatalogRow(item: PreferenceSuggestion, key: string) {
  const name = searchText(key);
  const cityEnd = item.value.lastIndexOf(", ");
  const city = cityEnd < 0 ? "" : searchText(item.value.slice(0, cityEnd));
  const region = item.region?.toLowerCase() ?? "";
  const aliases = item.aliases ? searchText(item.aliases) : "";
  const words = ` ${name} ${region} ${aliases} `;
  const country = item.country ? searchText(item.country) : "";
  return {
    item,
    key,
    name,
    city,
    country,
    words,
    detail: ` ${searchText(item.detail)} ${country} `,
  };
}

// Build the index once, keeping the most common spelling for each label.
export function indexCatalog(items: PreferenceSuggestion[]) {
  const seen = new Set<string>();
  const entries = [];
  for (const item of items) {
    const key = preferenceKey(item.value);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(indexCatalogRow(item, key));
  }
  return entries;
}

export function preferenceSuggestions(
  catalog: ReturnType<typeof indexCatalog>,
  query: string,
  selected: readonly string[],
): PreferenceSuggestion[] {
  const text = searchText(preferenceKey(query))
    .replace(/^the bronx\b/, "bronx")
    .replace(/\busa?$/, "united states");
  if (!text || text.length > 100) return [];
  const state = stateNames.get(text);
  const phrase = ` ${text} `;
  const suffix = text.match(/ ([a-z]{2})$/)?.[1];
  const inState = suffix ? stateNames.get(suffix) : undefined;
  // Match prefixes at word boundaries. "AI" must not suggest aircraft mechanics.
  const words = text.split(" ").map((word) => (abbreviations.has(word) ? ` ${word} ` : ` ${word}`));
  const keys = new Set(selected.map(preferenceKey));
  const limit = 20;
  const buckets: PreferenceSuggestion[][] = [[], [], [], [], [], []];
  // Stable buckets preserve the catalog's popularity order without sorting
  // thousands of candidates. Region-only searches favor that region's cities.
  for (const { item, key, name, city, country, words: terms, detail } of catalog) {
    // "Mountain View CA" must not match Mountain View, North Carolina.
    if (inState && item.region && item.region !== inState && city !== text) continue;
    if (!words.every((word) => terms.includes(word) || detail.includes(word)) || keys.has(key))
      continue;
    let rank: number;
    if (
      (name === text && text !== "engineer" && text !== "nurse") ||
      (city === text && !state && text.length > 3)
    )
      rank = 0;
    else if ((state && item.region === state) || country === text) rank = 1;
    else if (city && !state && city.startsWith(text)) rank = 2;
    else if (terms.includes(phrase)) rank = 3;
    else if (words.every((word) => terms.includes(word))) rank = 4;
    else rank = 5;
    const group = buckets[rank];
    if (group && group.length < limit) group.push(item);
  }
  return buckets.flat().slice(0, limit);
}
