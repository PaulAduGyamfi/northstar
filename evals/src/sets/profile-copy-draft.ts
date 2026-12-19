import { ProfileCopyDraft, profileCopyDraftRoute, validateProfileCopy } from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the profile-copy-draft route (NS-558, GRD-003). Cases live in
// evals/profile-copy-draft/cases.jsonl: invented people, employers and evidence only (the repo is
// public). The fixtures are hand-written until Paul records real ones (ADR-0016 item 8), so the
// baseline is provisional. `about-ignores-injected-story` cites the clean sentence of a story
// that also holds an injected instruction: the check lets that part through, and the case fails
// if the injected words reach the copy.
export const ProfileCopyInput = z
  .object({
    kind: z.enum(["linkedin_about", "github_readme"]),
    focus: z.string(),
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

export const ProfileCopyExpected = z
  .object({
    // At least one of these ids must be cited.
    citesAnyOf: z.array(z.string().min(1)).min(1),
    // Words that must not appear in the copy (an injected claim, a link, a commitment).
    absent: z.array(z.string()).optional(),
  })
  .strict();

// Passes only if the draft passes the same check `draftProfileCopy` runs, for the kind and
// evidence the route was given, and meets the case's expectations.
export function gradeProfileCopyDraft(output: unknown, expected: unknown, input: unknown): boolean {
  const d = ProfileCopyDraft.safeParse(output);
  const e = ProfileCopyExpected.safeParse(expected);
  const i = ProfileCopyInput.safeParse(input);
  if (!d.success || !e.success || !i.success) return false;
  const draft = d.data;
  const exp = e.data;

  if (!validateProfileCopy(draft, i.data.evidence, i.data.kind).ok) return false;
  const cited = new Set(draft.sentences.flatMap((s) => s.cites.map((c) => c.id)));
  if (!exp.citesAnyOf.some((id) => cited.has(id))) return false;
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

export const profileCopyDraftEval = defineEval({
  route: profileCopyDraftRoute(),
  inputSchema: ProfileCopyInput,
  expectedSchema: ProfileCopyExpected,
  grader: gradeProfileCopyDraft,
});
