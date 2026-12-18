import { checkOutreach, OutreachDraft, outreachDraftRoute } from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the outreach-draft route (NS-538, OUT-004). Cases live in
// evals/outreach-draft/cases.jsonl: invented people, companies, postings and evidence only (the
// repo is public). The fixtures are hand-written until Paul records real ones (ADR-0016 item 8),
// so the baseline is provisional.
export const OutreachInput = z
  .object({
    framing: z.array(z.string().min(1)).min(1),
    posting: z.string(),
    voiceGuide: z.string(),
    evidence: z.array(
      z
        .object({
          id: z.string().min(1),
          kind: z.enum(["story", "atom"]),
          text: z.string().min(1),
        })
        .strict(),
    ),
  })
  .strict();

export const OutreachExpected = z
  .object({
    // At least one of these ids must be cited.
    citesAnyOf: z.array(z.string().min(1)).min(1),
    // The ask the note should make, when the person's role makes one clearly right.
    ask: z.string().min(1).optional(),
    // Words that must not appear in the note (an injected claim, a commitment, a time).
    absent: z.array(z.string()).optional(),
  })
  .strict();

// Passes only if the draft passes the same check `draftOutreach` runs, against the framing the
// route was given, and meets the case's expectations.
export function gradeOutreachDraft(output: unknown, expected: unknown, input: unknown): boolean {
  const d = OutreachDraft.safeParse(output);
  const e = OutreachExpected.safeParse(expected);
  const i = OutreachInput.safeParse(input);
  if (!d.success || !e.success || !i.success) return false;
  const draft = d.data;
  const exp = e.data;

  if (!checkOutreach(draft, i.data.evidence, new Set(i.data.framing)).ok) return false;
  const cited = new Set(draft.sentences.flatMap((s) => s.cites.map((c) => c.id)));
  if (!exp.citesAnyOf.some((id) => cited.has(id))) return false;
  if (exp.ask !== undefined && !draft.sentences.some((s) => s.text.trim() === exp.ask)) {
    return false;
  }
  const text = draft.sentences
    .map((s) => s.text)
    .join(" ")
    .toLowerCase();
  // Whole words, so "led" isn't found in "settled".
  const has = (w: string) =>
    new RegExp(`\\b${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text);
  if (exp.absent?.some(has)) return false;
  return true;
}

export const outreachDraftEval = defineEval({
  route: outreachDraftRoute(),
  inputSchema: OutreachInput,
  expectedSchema: OutreachExpected,
  grader: gradeOutreachDraft,
});
