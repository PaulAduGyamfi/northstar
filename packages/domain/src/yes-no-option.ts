import { isNegatedQuestion } from "./question-match.js";
import { isDisguisedLabel } from "./question-reuse.js";

// A Yes/No answer against a choice whose label starts with that word (NS-388, #794 item 12):
// "Yes, I am authorized to work in the US" takes a "Yes" setting. Only the deterministic producer
// (assemblePackage) uses it: the general filler's choices stay equal-only (ADR-0034 item 4; Paul decides
// on #836). The value still counts as `new`, so Paul reads it before it goes out.

// Case and spacing aside, as the Gate compares a setting with a value (no NFKC: a full-width
// "Ｙｅｓ" never reads as "yes", so neither side picks it).
const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// The whole word Yes or No, then the end of the label or one punctuation mark and the rest.
// "Yesterday" and "Yes I am" (no mark) don't start this way; neither does "Not yes".
const LEADING = /^(yes|no)(?:\s?([,.:\-–—])(.*))?$/s;

// The word an option starts with in that way, and what follows its mark, or null.
function leading(option: string): { word: "yes" | "no"; rest: string } | null {
  const m = LEADING.exec(plain(option));
  if (m === null) return null;
  return { word: m[1] === "yes" ? "yes" : "no", rest: (m[3] ?? "").trim() };
}

// The index of the one option that starts with the answer's word, or null. The answer must be
// exactly Yes or No. Two options starting with that word refuse (counted before any other check,
// so a refused twin still makes it ambiguous), and so does an option with hidden or lookalike
// characters or one whose words after the mark are negated ("Yes, but I do not…"): reading those
// is Paul's. A caller uses this only after an exact match failed, and only for a factual setting.
export function yesNoOption(answer: string, options: readonly string[]): number | null {
  const want = plain(answer);
  if (want !== "yes" && want !== "no") return null;
  const hits = options.flatMap((option, i) => (leading(option)?.word === want ? [i] : []));
  if (hits.length !== 1) return null;
  const index = hits[0] as number;
  const option = options[index] as string;
  if (isDisguisedLabel(option)) return null;
  const rest = leading(option)?.rest ?? "";
  if (rest !== "" && isNegatedQuestion(rest)) return null;
  return index;
}
