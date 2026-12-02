// Readability (NS-328 slice 1, #574): every sentence a person can see reads at about a 6th-grade
// level. Plain code, no dependency: the Flesch-Kincaid grade of each sentence, from a word count
// and an English syllable estimate. Short labels (under MIN_WORDS words) aren't sentences and are
// left to the plain-words test.

export const MIN_WORDS = 4;
// A sentence passes at this grade or below. The bar is 6th grade; Flesch-Kincaid on one short
// sentence is noisy, so a little room above it.
export const MAX_GRADE = 8;
// And never longer than this many words, whatever its grade.
export const MAX_WORDS = 20;

// Vowel groups, less a silent final "e" or "-es"/"-ed", at least one: the widely shared syllable
// regex (the one in Stack Overflow's "count syllables" answers and the npm syllable-count snippets),
// lightly changed. It is an estimate: it undercounts some "-ted"/"-ded" words ("wanted" is 1) and
// overcounts a few ("beautiful" is 4), so a surprising failure may be the count, not the sentence.
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length === 0) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

// The words of a sentence: letters and apostrophes; numbers and symbols aren't words.
export function wordsOf(sentence: string): string[] {
  return sentence.match(/[A-Za-z][A-Za-z']*/g) ?? [];
}

// A text's sentences: split after . ! ? or : followed by a space, and at line breaks.
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?:])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Flesch-Kincaid swings wildly on a short sentence (one long word in four lifts it by grades), so
// only a sentence this long is graded; a shorter one is held to its words instead.
export const GRADED_FROM = 8;

// Long words a 13-year-old and an 80-year-old both know, and that Northstar can't say more
// simply. Any other word of four or more syllables makes a sentence too hard.
export const EVERYDAY = new Set([
  "application",
  "applications",
  "information",
  "everything",
  "notification",
  "notifications",
  "interviewing",
  "interviewer",
  "interviewers",
  "conversation",
  "activity",
  "requirement",
  "requirements",
]);

const isEveryday = (w: string) => EVERYDAY.has(w.toLowerCase().replace(/'s$/, ""));

// Names Northstar's pages use: the app, Google's products and the job sites it reads. A person reads
// a name whole, so one is never a hard word and counts like a two-syllable one. Only these: any
// other capitalized word is checked like the rest, so Title Case can't hide a hard word.
export const NAMES = new Set([
  "Northstar",
  "Gmail",
  "Google",
  "Greenhouse",
  "Lever",
  "Ashby",
  "SmartRecruiters",
  "Workable",
  "Workday",
]);

const isName = (w: string) => NAMES.has(w.replace(/'s$/, ""));

// The syllables a reader spends on a word: an everyday long word or a name reads like two.
const readSyllables = (w: string) =>
  isEveryday(w) || isName(w) ? Math.min(2, syllables(w)) : syllables(w);

// The Flesch-Kincaid grade of one sentence.
export function grade(sentence: string): number {
  const words = wordsOf(sentence);
  if (words.length === 0) return 0;
  const syl = words.reduce((n, w) => n + readSyllables(w), 0);
  return 0.39 * words.length + 11.8 * (syl / words.length) - 15.59;
}

// The words of four or more syllables that aren't everyday ones.
export function longWords(sentence: string): string[] {
  return wordsOf(sentence).filter((w) => readSyllables(w) >= 4);
}

// Why a sentence is too hard, or null when it reads easily.
export function tooHard(sentence: string): string | null {
  const n = wordsOf(sentence).length;
  if (n < MIN_WORDS) return null;
  if (n > MAX_WORDS) return `${n} words`;
  const long = longWords(sentence);
  if (long.length > 0) return `hard word: ${long.join(", ")}`;
  if (n < GRADED_FROM) return null;
  const g = grade(sentence);
  return g > MAX_GRADE ? `grade ${g.toFixed(1)}` : null;
}
