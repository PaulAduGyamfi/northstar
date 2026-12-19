import { type Route, untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import { z } from "zod";
import type { SectionSkillInput } from "./udemy-skills-route.js";

const SkillExtractionOutput = z.object({ skills: z.array(z.string().max(60)).max(6) });
type SkillExtractionOutput = z.infer<typeof SkillExtractionOutput>;
// Call only with permitted topic titles. No course, school or student details.
// The old SectionSkillInput shape lets the same strict offline grader cover both.
function render(input: SectionSkillInput) {
  const lines = [
    "Completed lesson: " + input.sectionTitle,
    ...input.lectureTitles.slice(0, 10),
  ].join("\n");
  return { stable: [], volatile: untrustedBlock("course_section", lines) };
}
export function academicSkillsRoute(): Route<SectionSkillInput, SkillExtractionOutput> {
  return {
    name: "coursework-skills",
    prompt: loadPrompt("coursework-skills", 1),
    tier: "small",
    maxTokens: 256,
    effort: "low",
    priority: "low",
    timeoutMs: 30000,
    serverFallback: false,
    retries: 0,
    output: SkillExtractionOutput,
    render,
  };
}
export function courseSectionSkillsRoute(): Route<SectionSkillInput, SkillExtractionOutput> {
  return {
    name: "course-section-skills",
    prompt: loadPrompt("course-section-skills", 1),
    tier: "small",
    maxTokens: 256,
    effort: "low",
    priority: "low",
    timeoutMs: 30000,
    serverFallback: false,
    retries: 0,
    output: SkillExtractionOutput,
    render,
  };
}
