import { MAX_SECTION_SKILLS } from "@northstar/domain";
import { type Route, untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import { z } from "zod";

// The udemy-section-skills route (NS-501): one completed course section in, up to
// MAX_SECTION_SKILLS skill names out. It lives here, not in apps/api, so its eval set can load
// it. The caller (`extractSectionSkills`, apps/api) runs the deterministic rules first and only
// adds the model's names on top; a failure falls back to the rules alone.

export const UDEMY_SECTION_SKILLS_VERSION = 1;

export type SectionSkillInput = {
  courseTitle: string;
  sectionTitle: string;
  lectureTitles: readonly string[];
};

export const SkillExtractionOutput = z.object({
  skills: z.array(z.string().max(60)).max(MAX_SECTION_SKILLS),
});
export type SkillExtractionOutput = z.infer<typeof SkillExtractionOutput>;

// The most lecture titles one request carries (unchanged from the route's first version).
const MAX_LECTURES = 40;

// No tools. Course and lecture titles come from Udemy's pages (untrusted, NFR-SEC-004).
export function udemySectionSkillsRoute(): Route<SectionSkillInput, SkillExtractionOutput> {
  const prompt = loadPrompt("udemy-section-skills", UDEMY_SECTION_SKILLS_VERSION);
  return {
    name: "udemy-section-skills",
    prompt,
    // Haiku since NS-513 (ADR-0076 "Moves"): recorded at 4/6, passing every case Opus's 3/6
    // passed. It has no server-side fallback; a refusal fails the call, and the caller keeps the
    // deterministic rules' skills alone.
    tier: "small",
    effort: "low",
    priority: "low",
    maxTokens: 256,
    timeoutMs: 15_000,
    output: SkillExtractionOutput,
    render: ({ courseTitle, sectionTitle, lectureTitles }) => {
      const lines = [
        `Course: ${courseTitle}`,
        `Completed section: ${sectionTitle}`,
        ...(lectureTitles.length > 0
          ? ["Lectures:", ...lectureTitles.slice(0, MAX_LECTURES).map((t) => `- ${t}`)]
          : []),
      ].join("\n");
      // The prompt is sent again as the stable block, as the route's first version did (NS-501
      // moves it word for word; changing the request is out of scope).
      return { stable: [prompt.text], volatile: untrustedBlock("course_section", lines) };
    },
  };
}
