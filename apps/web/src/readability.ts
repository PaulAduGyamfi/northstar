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

// Vowel groups, less a silent final "e", at least one: a common estimate, right for most words.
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
  "notification",
  "notifications",
  "information",
  "experience",
  "everything",
  "anything",
  "everyone",
  "automatically",
  "available",
  "interviewing",
  "interviewer",
  "interviewers",
  "conversation",
  "conversations",
  "activity",
  "requirement",
  "requirements",
  "unfortunately",
]);

const isEveryday = (w: string) => EVERYDAY.has(w.toLowerCase().replace(/'s$/, ""));

// A capitalized word after the first is a name (America, SmartRecruiters): people read a name
// whole, so it is never a hard word and counts like a two-syllable one. The first word's capital
// says nothing, so it is checked like any other.
const isName = (w: string, i: number) => i > 0 && /^[A-Z]/.test(w);

// The syllables a reader spends on a word: an everyday long word or a name reads like two.
const readSyllables = (w: string, i: number) =>
  isEveryday(w) || isName(w, i) ? Math.min(2, syllables(w)) : syllables(w);

// The Flesch-Kincaid grade of one sentence.
export function grade(sentence: string): number {
  const words = wordsOf(sentence);
  if (words.length === 0) return 0;
  const syl = words.reduce((n, w, i) => n + readSyllables(w, i), 0);
  return 0.39 * words.length + 11.8 * (syl / words.length) - 15.59;
}

// The words of four or more syllables that aren't everyday ones.
export function longWords(sentence: string): string[] {
  return wordsOf(sentence).filter((w, i) => readSyllables(w, i) >= 4);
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
