import { normalize } from "../validate.js";
import { lineText } from "./tailor.js";
import type { Line, MasterAtom, MasterResume, TailoredResume } from "./types.js";
import type { TailorFailure } from "./validate.js";

// What a reworded line may not drop from the atoms it cites (NS-424): the word checks
// (`unbackedWords`) only ask that every word is in the atoms, so "Assisted engineers who designed
// the API" could become "Designed the API", and "from 400 ms to 200 ms" could become "to 200 ms".
// Plain code over words: it proves these markers stay, not that the meaning does.

// Words that say Paul's part was a share or a help, by stem.
const QUALIFIER_STEMS = new Set([
  "assist",
  "help",
  "support",
  "contribut",
  "participat",
  "collaborat",
]);
// Words that turn a statement around.
const NEGATIONS = new Set(["not", "no", "never", "without", "none", "nor", "cannot"]);
// A from-to pair of numbers ("from 400 ms to 200 ms", "from $1.2M to $3M").
const FROM_TO =
  /\bfrom\s+(\$?\d[\d.,]*[%\p{L}]*)(?:\s+[\p{L}%]+)?\s+to\s+(\$?\d[\d.,]*[%\p{L}]*)/giu;

// Edge punctuation off a word, by index rather than an end-anchored regex, which backtracks
// quadratically on a long run of punctuation (a long model line could stall the event loop).
const KEEP_START = /[\p{L}\p{N}]/u;
const KEEP_END = /[\p{L}\p{N}'’-]/u;
function trimEdges(word: string): string {
  const chars = [...word];
  let start = 0;
  let end = chars.length;
  while (start < end && !KEEP_START.test(chars[start] ?? "")) start += 1;
  while (end > start && !KEEP_END.test(chars[end - 1] ?? "")) end -= 1;
  return chars.slice(start, end).join("");
}

function words(text: string): string[] {
  return normalize(text)
    .toLowerCase()
    .split(/\s+/)
    .map(trimEdges)
    .filter((w) => w !== "");
}

// A word's rough stem: "designed", "designing" and "designs" are one; "led" stays "led".
export function stem(word: string): string {
  const w = word.toLowerCase().replace(/[^\p{L}-]/gu, "");
  for (const suffix of ["ing", "ed", "es", "s", "e"]) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return w.slice(0, -suffix.length);
  }
  return w;
}

const isNegation = (w: string) => NEGATIONS.has(w) || /n['’]t$/u.test(w);
const qualifierOf = (w: string): string | null => {
  if (/^co-\p{L}/u.test(w)) return stem(w);
  const s = stem(w);
  return QUALIFIER_STEMS.has(s) ? s : null;
};

// A pair's number as `words` reads it: no "$" before it, no sentence "." or "," after it, so
// "from 400 to 200." still matches the line's "200".
const number = (raw: string | undefined) => trimEdges((raw ?? "").toLowerCase());

function pairs(text: string): [string, string][] {
  return [...normalize(text).matchAll(FROM_TO)].map((m) => [number(m[1]), number(m[2])]);
}

// Problems with one line against its cited atoms. A summary line speaks across atoms, so only a
// role line must keep each atom's leading verb.
function lineProblems(item: string, line: Line, atoms: MasterAtom[], keepVerb: boolean) {
  const out: TailorFailure[] = [];
  const said = words(line.text);
  const saidStems = new Set(said.map(stem));
  const saidQualifiers = new Set(said.map(qualifierOf).filter((q) => q !== null));
  const cited = atoms.filter((a) => line.atomIds.includes(a.id));
  for (const atom of cited) {
    const source = lineText(atom);
    const own = words(source);
    const verb = own[0];
    if (keepVerb && verb !== undefined && !saidStems.has(stem(verb))) {
      out.push({ item, problem: "it drops its atom's leading verb" });
    }
    for (const q of own.map(qualifierOf)) {
      if (q !== null && !saidQualifiers.has(q)) {
        out.push({ item, problem: "it drops a word saying the work was shared" });
        break;
      }
    }
    if (own.some(isNegation) && !said.some(isNegation)) {
      out.push({ item, problem: "it drops a negation" });
    }
    const shown = new Set(said);
    const kept = pairs(line.text).map(([a, b]) => `${a}>${b}`);
    for (const [from, to] of pairs(source)) {
      const mentions = shown.has(from) || shown.has(to);
      if (mentions && !kept.includes(`${from}>${to}`)) {
        out.push({ item, problem: "it changes a from-to pair of numbers" });
      }
    }
  }
  return out;
}

export function meaningChanges(output: TailoredResume, master: MasterResume): TailorFailure[] {
  return [
    ...output.summary.flatMap((l, i) => lineProblems(`summary line ${i}`, l, master.atoms, false)),
    ...output.sections.flatMap((s, si) =>
      s.lines.flatMap((l, li) => lineProblems(`section ${si} line ${li}`, l, master.atoms, true)),
    ),
  ];
}
