import type { ExtractedSkillInput } from "@northstar/db";
import {
  extractSkillsFromSection,
  MAX_SECTION_SKILLS,
  normalizeSkillName,
} from "@northstar/domain";
import type { LlmGateway } from "@northstar/llm";
import { udemySectionSkillsRoute } from "@northstar/profile";

// Extracts clean, concrete technical skill names from a completed Udemy course section.
// Always runs local deterministic rules first, then optionally augments with Claude (if
// configured and within budget), falling back silently to rules-only on any failure.
// The route itself (prompt, schema, request) lives in @northstar/profile with its eval set
// (NS-501).

export async function extractSectionSkills(input: {
  courseTitle: string;
  sectionTitle: string;
  lectureTitles: readonly string[];
  llm?: LlmGateway;
}): Promise<ExtractedSkillInput[]> {
  const results: ExtractedSkillInput[] = [];
  const seen = new Set<string>();

  const push = (raw: string, source: "rules" | "rules_model") => {
    if (results.length >= MAX_SECTION_SKILLS) return;
    const clean = normalizeSkillName(raw);
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    results.push({ name: clean, source });
  };

  for (const name of extractSkillsFromSection({
    courseTitle: input.courseTitle,
    sectionTitle: input.sectionTitle,
    lectureTitles: input.lectureTitles,
  })) {
    push(name, "rules");
  }

  if (input.llm && results.length < MAX_SECTION_SKILLS) {
    try {
      const outcome = await input.llm.call(udemySectionSkillsRoute(), {
        courseTitle: input.courseTitle,
        sectionTitle: input.sectionTitle,
        lectureTitles: input.lectureTitles,
      });
      if (outcome.kind === "Ok") {
        for (const name of outcome.output.skills) {
          push(name, "rules_model");
        }
      }
    } catch {
      // Fall back silently to rules-only if the model isn't configured, paused, or errors out.
    }
  }

  return results;
}
