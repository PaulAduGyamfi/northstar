import { z } from "zod";

// The structured output of the cover-letter route (NS-390): the letter's body only, in paragraphs
// of sentences, each sentence citing Paul's stories or resume lines with a verbatim excerpt. The
// greeting, opening, closing and signature are plain code (frame.ts), so the model never writes
// the company, the role or Paul's name.

export const COVER_LETTER_MAX_PARAGRAPHS = 3;
export const COVER_LETTER_MAX_PARAGRAPH_SENTENCES = 5;
// Across the letter: a cover letter, not an essay.
export const COVER_LETTER_MAX_SENTENCES = 10;

const Cite = z.object({
  // A story or atom id from the evidence the route was given.
  id: z.string().min(1),
  // An excerpt copied exactly from that item's text.
  quote: z.string().min(1),
});

const Sentence = z.object({
  text: z.string().min(1),
  // At least one: there are no framing sentences of the model's own.
  cites: z.array(Cite).min(1),
});

const Paragraph = z.object({
  sentences: z.array(Sentence).min(1).max(COVER_LETTER_MAX_PARAGRAPH_SENTENCES),
});

export const CoverLetterDraft = z.object({
  paragraphs: z.array(Paragraph).min(1).max(COVER_LETTER_MAX_PARAGRAPHS),
  // Questions for Paul when the evidence is too thin. At most two; empty when the letter holds.
  followUps: z.array(z.string().min(1).max(200)).max(2),
});

export type CoverLetterDraft = z.infer<typeof CoverLetterDraft>;
