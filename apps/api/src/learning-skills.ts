import { skillList, skillsIn } from "@northstar/evidence";
import type { LlmGateway } from "@northstar/llm";
import { academicSkillsRoute, courseSectionSkillsRoute } from "@northstar/profile";

// Only a topic typed expressly for this action. No file, course history,
// provider response or document metadata may be passed to this helper.
export async function topicSuggestions(
  kind: "academic" | "module",
  topic: string,
  model?: LlmGateway,
) {
  const local = skillsIn(topic);
  if (
    local.some((s) => s.toLowerCase() === topic.trim().toLowerCase()) ||
    !model ||
    !skillList.safeParse([topic]).success ||
    /[<>=]|\d{4}|\b(?:id|sid|name|dob|number)\b/i.test(topic)
  )
    return local;
  try {
    const result = await model.call(
      kind === "academic" ? academicSkillsRoute() : courseSectionSkillsRoute(),
      { courseTitle: "", sectionTitle: topic, lectureTitles: [] },
    );
    if (result.kind !== "Ok") return local;
    const known = new Set(local.map((x) => x.toLowerCase()));
    for (const skill of result.output.skills) {
      const k = skill.trim().toLowerCase();
      if (
        known.has(k) ||
        !new RegExp(
          "(?:^|[^\\p{L}\\p{N}])" +
            k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
            "(?:$|[^\\p{L}\\p{N}])",
          "iu",
        ).test(topic) ||
        !skillList.safeParse([skill]).success
      )
        continue;
      local.push(skill.trim());
      known.add(k);
    }
  } catch {
    return local;
  }
  return local.slice(0, 40);
}
