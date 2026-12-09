import { normalize } from "./text-normalize.js";

export function numbers(text: string): Set<string> {
  return new Set(text.match(/\d+(?:[.,]\d+)*/g) ?? []);
}

export function hasWhole(haystack: string, value: string): boolean {
  const needle = normalize(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = "[\\p{L}\\p{N}+#]";
  return needle !== "" && new RegExp(`(?<!${word})${needle}(?!${word})`, "u").test(haystack);
}

export function quotedIn(text: string, quote: string): boolean {
  const needle = quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (needle === "") return false;
  const word = "[\\p{L}\\p{N}+#]";
  const before = `(?<!${word})(?<!\\d[.,])(?<!\\p{L}')${/^\d/.test(quote) ? "(?<!-)" : ""}`;
  const after = `(?!${word})(?![.,]\\d)${/\p{L}$/u.test(quote) ? "(?!'t(?!\\p{L}))" : ""}`;
  return new RegExp(`${before}${needle}${after}`, "u").test(text);
}
