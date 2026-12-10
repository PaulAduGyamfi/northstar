import type { EvidenceItem } from "../answer/evidence.js";
import { type AnswerFailure, validateAnswerDraft } from "../answer/validate.js";
import { claimWordFailures, hasHiddenSpace } from "../reply/validate.js";
import { COVER_LETTER_MAX_SENTENCES, type CoverLetterDraft } from "./schema.js";

// The deterministic check for cover letters (NS-390, ADR-0004): plain code, no model. Every body
// sentence must rest on Paul's stories and resume lines: the answer-draft rules (it cites, its
// quotes are in their items, its numbers come from its own quotes, its names from what it cites)
// and the reply-draft word rules (no link, symbol, lookalike letter, time or commitment word its
// quotes don't hold, no hidden space). A letter goes out under Paul's name to an employer, so it
// can't promise a start date, a salary or a move the evidence doesn't. A failure names the
// sentence by its place in the letter (counting from 0 across paragraphs) and the problem only.
export type CoverLetterFailure = AnswerFailure;
export type CoverLetterValidation = { ok: true } | { ok: false; failures: CoverLetterFailure[] };

// The body's limit when the form sets none: about a page with the framing around it.
export const COVER_LETTER_MAX_CHARS = 2_500;

// The body's sentences in reading order, across paragraphs.
export function coverLetterSentences(
  draft: CoverLetterDraft,
): CoverLetterDraft["paragraphs"][number]["sentences"] {
  return draft.paragraphs.flatMap((p) => p.sentences);
}

// The body as text: sentences joined by a space, paragraphs by a blank line.
export function coverLetterBody(draft: CoverLetterDraft): string {
  return draft.paragraphs.map((p) => p.sentences.map((s) => s.text.trim()).join(" ")).join("\n\n");
}

export function validateCoverLetter(
  draft: CoverLetterDraft,
  evidence: readonly EvidenceItem[],
  // The most characters the body may have; the default when the caller has no form limit.
  limit: number = COVER_LETTER_MAX_CHARS,
): CoverLetterValidation {
  const sentences = coverLetterSentences(draft);
  const failures: CoverLetterFailure[] = [];
  if (sentences.length > COVER_LETTER_MAX_SENTENCES) {
    failures.push({
      sentence: null,
      problem: `more than ${COVER_LETTER_MAX_SENTENCES} sentences`,
    });
  }
  // The answer rules over the whole body at once: its sentence numbers are the letter's own.
  const answer = validateAnswerDraft({ sentences, followUps: [] }, evidence, null);
  if (!answer.ok) failures.push(...answer.failures);
  sentences.forEach((sentence, index) => {
    claimWordFailures(sentence, (problem) => failures.push({ sentence: index, problem }));
    if (hasHiddenSpace(sentence.text)) {
      failures.push({ sentence: index, problem: "the sentence has a hidden or unusual space" });
    }
  });
  if (coverLetterBody(draft).length > limit) {
    failures.push({ sentence: null, problem: `longer than the limit of ${limit} characters` });
  }
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}
