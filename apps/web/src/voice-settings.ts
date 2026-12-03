import { z } from "zod";

// "How you write" (NS-324 slice 3, ANS-007): the API's answer and the words for it. The API
// measures the samples with the command's own code (`measureVoice`, no model) and keeps only the
// counts and a few short phrases, never the samples.

const Measures = z.object({
  samples: z.number(),
  words: z.number(),
  sentenceWords: z.number(),
  contractionsPer100: z.number(),
  iPer100: z.number(),
  wePer100: z.number(),
  exclamationShare: z.number(),
  phrases: z.array(z.string()),
});
export type VoiceMeasures = z.infer<typeof Measures>;

export const VoiceBody = z.object({
  newest: z
    .object({
      version: z.number(),
      reviewed: z.boolean(),
      measures: Measures,
      kept: z.array(z.string()).nullable(),
    })
    .nullable(),
});
export type VoiceView = z.infer<typeof VoiceBody>;

// The command's own bounds (MIN_SAMPLES, MAX_SAMPLES, MAX_SAMPLE_WORDS in packages/profile).
export const MIN_SAMPLES = 5;
export const MAX_SAMPLES = 10;
export const MAX_SAMPLE_WORDS = 5000;
// The API's cap on one box, so a pasted file can't fill the request.
export const MAX_SAMPLE_CHARS = 60_000;

// The command's own word count (`words` in packages/profile's voice/words.ts, copied: the web app
// doesn't import it), so the page refuses exactly what the command refuses: look-alike letters
// read as plain ones, hidden format characters dropped, and "don't" one word.
export const wordCount = (text: string): number =>
  (
    text
      .normalize("NFKC")
      .replace(/\p{Cf}/gu, "")
      .toLowerCase()
      .replace(/[’ʼ]/g, "'")
      .match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? []
  ).length;

// What to fix before sending, or null. Empty boxes are left out, not refused.
export function samplesProblem(samples: readonly string[]): string | null {
  const filled = samples.filter((s) => s.trim() !== "");
  if (filled.length < MIN_SAMPLES) {
    return `Paste at least ${MIN_SAMPLES} things you wrote. You have ${filled.length} so far.`;
  }
  if (filled.length > MAX_SAMPLES) return `Use at most ${MAX_SAMPLES} pieces of writing.`;
  // Named by its box, the number Paul sees on the page.
  const long = samples.findIndex((s) => s.trim() !== "" && wordCount(s) > MAX_SAMPLE_WORDS);
  if (long >= 0) return `Piece ${long + 1} is too long. Use at most ${MAX_SAMPLE_WORDS} words.`;
  return null;
}

// The boxes to send: the filled ones, in order.
export const filledSamples = (samples: readonly string[]): string[] =>
  samples.filter((s) => s.trim() !== "");

// The box (1-based, as labelled) of the nth filled one sent, which is how the API counts.
export function boxOf(samples: readonly string[], sent: number): number {
  let seen = 0;
  for (const [i, s] of samples.entries()) {
    if (s.trim() !== "") seen += 1;
    if (seen === sent) return i + 1;
  }
  return sent;
}

// "1 time", "4 times": a rate per 100 words, rounded to a whole number.
const times = (rate: number): string => {
  const n = Math.round(rate);
  return `${n} ${n === 1 ? "time" : "times"}`;
};

// The guide in plain sentences, from the measurements. Numbers only, never Paul's text.
export function guideLines(m: VoiceMeasures): string[] {
  const c = m.contractionsPer100;
  const often = c >= 2 ? "often" : c >= 0.5 ? "sometimes" : "rarely";
  return [
    `Your sentences are about ${m.sentenceWords} words long.`,
    `You ${often} use short forms like "don't" and "I'm".`,
    `In every 100 words you say "I" about ${times(m.iPer100)} and "we" about ${times(m.wePer100)}.`,
    m.exclamationShare >= 0.2
      ? 'You sometimes end a sentence with "!".'
      : 'You rarely end a sentence with "!".',
  ];
}

// Each phrase's choice when the page opens: what Paul's last decision on this version kept, else
// keep every phrase (he can drop any).
export function initialChoices(view: VoiceView): Record<string, boolean> {
  const newest = view.newest;
  if (newest === null) return {};
  const kept = newest.kept;
  return Object.fromEntries(
    newest.measures.phrases.map((p) => [p, kept === null ? true : kept.includes(p)]),
  );
}

// The decision to send: every phrase of the version, once, as keep or drop.
export function decision(
  phrases: readonly string[],
  choices: Record<string, boolean>,
): { keep: string[]; drop: string[] } {
  return {
    keep: phrases.filter((p) => choices[p] !== false),
    drop: phrases.filter((p) => choices[p] === false),
  };
}

// The words for a measure answer.
// `box` turns the API's place among the pieces sent into the box Paul sees (`boxOf`).
export function measureWords(
  status: number,
  body: { phrases?: unknown; error?: unknown },
  box: (sent: number) => number = (n) => n,
): string {
  if (status === 200) {
    const n = typeof body.phrases === "number" ? body.phrases : 0;
    return n === 0
      ? "Done. Northstar found no phrases you repeat, so it uses only the counts."
      : "Done. Choose which of your phrases Northstar may use, then save.";
  }
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  const error = typeof body.error === "string" ? body.error : "";
  if (error === "invalid:count") {
    return `Paste ${MIN_SAMPLES} to ${MAX_SAMPLES} things you wrote.`;
  }
  const place = /^invalid:(empty|too_long):(\d+)$/.exec(error);
  if (place) {
    const n = box(Number(place[2]));
    return place[1] === "empty"
      ? `Piece ${n} has no words. Paste some writing there or clear it.`
      : `Piece ${n} is too long. Use at most ${MAX_SAMPLE_WORDS} words.`;
  }
  return "Northstar couldn't do this right now. Try again in a minute.";
}

// The words for a review answer.
export function reviewWords(status: number, body: { error?: unknown }): string {
  if (status === 200) return "Saved. Northstar writes in your voice from now on.";
  if (status === 401) return "You've been signed out. Sign in again, then save.";
  if (status === 409 && body.error === "changed") {
    return "Your writing was measured again since you opened this page. Choose again.";
  }
  return "Northstar couldn't save this right now. Try again in a minute.";
}
