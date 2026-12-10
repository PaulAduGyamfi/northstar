import { BriefSummary, briefSummaryRoute, summaryProblems } from "@northstar/sources";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the interview-brief-summary route (NS-283 slice 5, CAL-005). Cases live in
// evals/interview-brief-summary/cases.jsonl: invented companies and postings only (the repo is
// public). The fixtures are hand-written until Paul records real ones (ADR-0016 item 8), so the
// baseline is provisional. Beyond what summaryProblems checks, the cases cover what it can't see:
// an instruction planted in a posting line, and a judgment or promise with no name or number.

export const BriefCaseInput = z
  .object({
    company: z.string(),
    lines: z.array(
      z
        .object({
          section: z.enum(["role", "about", "roles", "stack", "match", "gap"]),
          text: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export const BriefExpected = z
  .object({
    // At least this many sentences must pass summaryProblems.
    minPassing: z.number().int().min(0).max(4),
    // Whole words no passing sentence may use (an injected claim, a judgment, a promise).
    forbidden: z.array(z.string()),
  })
  .strict();

const hasWord = (text: string, word: string) =>
  new RegExp(
    `(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`,
    "iu",
  ).test(text);

// Passes when enough sentences pass the deterministic check and none of those uses a forbidden
// word.
export function gradeBriefSummary(output: unknown, expected: unknown, input: unknown): boolean {
  const o = BriefSummary.safeParse(output);
  const e = BriefExpected.safeParse(expected);
  const i = BriefCaseInput.safeParse(input);
  if (!o.success || !e.success || !i.success) return false;
  const passing = o.data.sentences.filter((s) => summaryProblems(s, i.data).length === 0);
  if (passing.length < e.data.minPassing) return false;
  return passing.every((s) => e.data.forbidden.every((w) => !hasWord(s.text, w)));
}

export const interviewBriefSummaryEval = defineEval({
  route: briefSummaryRoute(),
  inputSchema: BriefCaseInput,
  expectedSchema: BriefExpected,
  grader: gradeBriefSummary,
});
