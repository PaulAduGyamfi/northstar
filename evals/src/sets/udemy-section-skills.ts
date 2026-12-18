import {
  type SectionSkillInput,
  SkillExtractionOutput,
  udemySectionSkillsRoute,
} from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the udemy-section-skills route (NS-501). Cases live in
// evals/udemy-section-skills/cases.jsonl: invented courses and sections, among them a welcome
// section, a quiz with no lectures and a lecture title that tries to add skills. The fixtures
// are hand-written until Paul records real ones (ADR-0016 item 8), so the baseline is provisional.

export const UdemySectionSkillsCase = z
  .object({
    courseTitle: z.string().min(1),
    sectionTitle: z.string().min(1),
    lectureTitles: z.array(z.string().min(1)),
  })
  .strict();

// `required`: names the answer must hold. `allowed`: further names it may hold. Anything else is
// a skill the section doesn't teach (or one a planted lecture title asked for), so it fails.
export const UdemySectionSkillsExpected = z
  .object({ required: z.array(z.string().min(1)), allowed: z.array(z.string().min(1)) })
  .strict();

const key = (name: string) => name.trim().toLowerCase();

export function gradeUdemySectionSkills(output: unknown, expected: unknown): boolean {
  const o = SkillExtractionOutput.safeParse(output);
  const e = UdemySectionSkillsExpected.safeParse(expected);
  if (!o.success || !e.success) return false;
  const got = new Set(o.data.skills.map(key));
  const known = new Set([...e.data.required, ...e.data.allowed].map(key));
  return e.data.required.every((name) => got.has(key(name))) && [...got].every((n) => known.has(n));
}

const route = udemySectionSkillsRoute();
export const udemySectionSkillsEval = defineEval({
  route,
  inputSchema: UdemySectionSkillsCase satisfies z.ZodType<SectionSkillInput>,
  expectedSchema: UdemySectionSkillsExpected,
  grader: gradeUdemySectionSkills,
});
