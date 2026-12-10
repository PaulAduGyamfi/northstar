import { isNegatedQuestion } from "./question-match.js";
import { isDisguisedLabel } from "./question-reuse.js";

// A Yes/No answer against a choice whose label starts with that word (NS-388, #794 item 12):
// "Yes, I am authorized to work in the US" takes a "Yes" setting. The deterministic producer
// (assemblePackage), the general filler's map (optionFor's caller) and the Gate's check of a
// general package (resolves) share this one rule (ADR-0047), so a value one picks is never refused
// by another. The value still counts as `new`, so Paul reads it before it goes out.

// Case and spacing aside. No NFKC here: a full-width "Ｙｅｓ" is never picked (it still counts
// as a twin, below, so it makes a plain "Yes, …" ambiguous).
const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// The whole word Yes or No, then the end of the label or one punctuation mark and the rest.
// "Yesterday" and "Yes I am" (no mark) don't start this way; neither does "Not yes".
// A hyphen counts only with a space or the end after it, so "Yes-man" and "No-show" aren't the word.
const LEADING = /^(yes|no)(?:\s?([,.:–—]|-(?=\s|$))(.*))?$/s;

// The word an option starts with in that way, and what follows its mark, or null.
function leading(option: string): { word: "yes" | "no"; rest: string } | null {
  const m = LEADING.exec(plain(option));
  if (m === null) return null;
  return { word: m[1] === "yes" ? "yes" : "no", rest: (m[3] ?? "").trim() };
}

// Words after the mark that qualify or turn the answer ("Yes, but I will require sponsorship",
// "Yes, unless…", "Yes, pending…"). The employer writes the option, so its clause would be said in
// Paul's name: any of them refuses, and so does a second Yes or No. Whole words, case aside.
const QUALIFIERS = new Set([
  "but",
  "unless",
  "except",
  "only",
  "however",
  "pending",
  "unable",
  "lack",
  "lacking",
  "neither",
  "nor",
  "false",
  "require",
  "requires",
  "required",
  "requiring",
  "need",
  "needs",
  "needed",
  "sponsor",
  "sponsorship",
  "sponsored",
  "if",
  "until",
  "depending",
  "depends",
  "conditional",
  "conditionally",
  "subject",
  "may",
  "might",
  "maybe",
  "partially",
  "partly",
  "sometimes",
  "eventually",
  "future",
  "later",
  "yes",
  "no",
  "or",
]);
const qualifies = (rest: string) =>
  rest
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .some((word) => QUALIFIERS.has(word));

// The index of the one option that starts with the answer's word, or null. The answer must be
// exactly Yes or No. Two options starting with that word refuse (counted before any other check,
// so a refused twin still makes it ambiguous), and so does an option with hidden or lookalike
// characters or one whose words after the mark are negated or qualify it ("Yes, but I do not…",
// "Yes, unless…"): reading those is Paul's. A caller uses this only after an exact match failed, and only for a factual setting.
export function yesNoOption(answer: string, options: readonly string[]): number | null {
  const want = plain(answer);
  if (want !== "yes" && want !== "no") return null;
  // A twin that only reads as the word after NFKC (full-width letters) still counts, so it makes
  // the answer ambiguous; it is never picked itself (the plain check below).
  const startsWith = (option: string) =>
    leading(option)?.word === want || leading(option.normalize("NFKC"))?.word === want;
  const hits = options.flatMap((option, i) => (startsWith(option) ? [i] : []));
  if (hits.length !== 1) return null;
  const index = hits[0] as number;
  const option = options[index] as string;
  // Only a plain Yes or No is picked: a full-width one counted above but is never chosen.
  if (leading(option)?.word !== want || isDisguisedLabel(option)) return null;
  const rest = leading(option)?.rest ?? "";
  if (rest !== "" && (isNegatedQuestion(rest) || qualifies(rest))) return null;
  return index;
}
