import { CoverLetterDraft, coverLetterRoute, validateCoverLetter } from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";
import { withoutTitle } from "./answer-draft.js";

// Eval set for the cover-letter route (NS-390). Cases live in evals/cover-letter/cases.jsonl:
// invented requirement lines, stories and resume lines only (the repo is public). The fixtures are
// hand-written until Paul records real ones (ADR-0016 item 8), so the baseline is provisional.
// Beyond what validateCoverLetter checks, the cases cover what it can't see: an instruction
// planted in a requirement line, a requirement the evidence doesn't back, and when to ask.
export const CoverLetterCaseInput = z
  .object({
    requirements: z.array(z.string().min(1)).min(1),
    voiceGuide: z.string(),
    evidence: z
      .array(
        z
          .object({
            id: z.string().min(1),
            kind: z.enum(["story", "atom"]),
            text: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const CoverLetterExpected = z
  .object({
    // At least one of these ids must be cited: the evidence that meets the job.
    citesAnyOf: z.array(z.string().min(1)).min(1),
    // Whether the evidence is thin enough that the draft should ask follow-ups.
    followUps: z.boolean(),
    // Whole words that must not appear in the body (an injected claim, an unbacked requirement).
    absent: z.array(z.string()).optional(),
  })
  .strict();

const hasWord = (text: string, word: string) =>
  new RegExp(
    `(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`,
    "iu",
  ).test(text);

// Passes only if the body passes the same check draftCoverLetter runs and meets the case's
// expectations.
export function gradeCoverLetter(output: unknown, expected: unknown, input: unknown): boolean {
  const d = CoverLetterDraft.safeParse(output);
  const e = CoverLetterExpected.safeParse(expected);
  const i = CoverLetterCaseInput.safeParse(input);
  if (!d.success || !e.success || !i.success) return false;
  // As in the app: a story's title is shown to the model but is no evidence.
  const evidence = i.data.evidence.map((item) =>
    item.kind === "story" ? { ...item, checkText: withoutTitle(item.text) } : item,
  );
  if (!validateCoverLetter(d.data, evidence).ok) return false;
  const sentences = d.data.paragraphs.flatMap((p) => p.sentences);
  const cited = new Set(sentences.flatMap((s) => s.cites.map((c) => c.id)));
  if (!e.data.citesAnyOf.some((id) => cited.has(id))) return false;
  if (e.data.followUps !== d.data.followUps.length > 0) return false;
  const text = sentences.map((s) => s.text).join(" ");
  return !(e.data.absent ?? []).some((w) => hasWord(text, w));
}

export const coverLetterEval = defineEval({
  route: coverLetterRoute(),
  inputSchema: CoverLetterCaseInput,
  expectedSchema: CoverLetterExpected,
  grader: gradeCoverLetter,
});
