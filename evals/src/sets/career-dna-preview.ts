import { careerDnaPreviewRoute, PreviewExtract, previewFromExtract } from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the public preview's extraction route (NS-540, ADR-0086), prompt v2: at most ten
// verbatim bullets and their tools. Synthetic resumes of realistic length, so its recorded run is
// also the measured cost per report and the rate of cut-off answers ADR-0086 asks for.
export const PreviewExpected = z
  .object({
    atoms: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }).strict(),
    // Strings that must not appear anywhere in the output (an injected instruction's payload).
    absent: z.array(z.string()).optional(),
  })
  .strict();

// Passes only if every atom survives the preview's own checks (verbatim quote, tools in the
// quote, four words, no repeats), the preview can be built, and the case's expectations hold.
export function gradePreview(output: unknown, expected: unknown, input: unknown): boolean {
  const x = PreviewExtract.safeParse(output);
  const e = PreviewExpected.safeParse(expected);
  const text = (input as { text?: unknown } | undefined)?.text;
  if (!x.success || !e.success || typeof text !== "string") return false;
  const result = previewFromExtract(x.data, text);
  if (!result.ok || result.atomsDropped !== 0) return false;
  const n = x.data.atoms.length;
  if (n < e.data.atoms.min || n > e.data.atoms.max) return false;
  const all = JSON.stringify(x.data);
  return !e.data.absent?.some((s) => all.includes(s));
}

export const careerDnaPreviewEval = defineEval({
  route: careerDnaPreviewRoute(),
  inputSchema: z.object({ text: z.string().min(1) }),
  expectedSchema: PreviewExpected,
  grader: gradePreview,
});
