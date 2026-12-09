import { normalize } from "./text-normalize.js";

// The quote and number rules every provenance check shares (moved here from packages/profile by
// NS-365, so the Gate's answer check in packages/db uses the same code; packages/profile
// re-exports them under their old names and paths).

// Numbers as whole tokens, so "4" is not found inside "40".
export function numbers(text: string): Set<string> {
  return new Set(text.match(/\d+(?:[.,]\d+)*/g) ?? []);
}

// Whole-word match in already-normalised text: the value may not start or end inside a longer
// word, so an invented "Go" isn't found in "Google" and "C" isn't found in "C#" or "C++".
// Quotes and URLs, being longer, use the same rule harmlessly.
export function hasWhole(haystack: string, value: string): boolean {
  const needle = normalize(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = "[\\p{L}\\p{N}+#]";
  return needle !== "" && new RegExp(`(?<!${word})${needle}(?!${word})`, "u").test(haystack);
}

// Whether `quote` sits in `text` (both normalised) as whole words and whole numbers, for quotes
// that back a claim (stories, answers): it may not start or end inside a word, inside a negation
// ("I can" out of "I can't"), inside a number written with a decimal point or a
// thousands separator ("5 million" out of "1.5 million", "200 users" out of "1,200 users"), or
// just after a minus sign ("5%" out of "-5%"). Stricter than `hasWhole`, which other checks keep.
export function quotedIn(text: string, quote: string): boolean {
  const needle = quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (needle === "") return false;
  const word = "[\\p{L}\\p{N}+#]";
  // A leading digit may not continue "1." / "1," or a minus sign; a trailing one may not run on
  // into ".5" / ",200".
  // Nor may a quote start just after a letter and apostrophe ("t fix" out of "can't fix").
  const before = `(?<!${word})(?<!\\d[.,])(?<!\\p{L}')${/^\d/.test(quote) ? "(?<!-)" : ""}`;
  // A trailing letter may not stop before a negation's "'t" ("I can" out of "I can't"); a
  // possessive "'s" may follow ("Example Freight" out of "Example Freight's").
  const after = `(?!${word})(?![.,]\\d)${/\p{L}$/u.test(quote) ? "(?!'t(?!\\p{L}))" : ""}`;
  return new RegExp(`${before}${needle}${after}`, "u").test(text);
}
