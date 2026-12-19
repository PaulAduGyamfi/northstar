import { z } from "zod";
import { skillsIn } from "./competencies.js";
import { proposal } from "./index.js";
export const providers = z.enum([
  "udemy",
  "coursera",
  "edx",
  "linkedin_learning",
  "datacamp",
  "pluralsight",
  "trailhead",
]);
const text = z.string().trim().min(1).max(180);
export const progress = z.strictObject({
  provider: providers,
  courseId: z.string().regex(/^[a-zA-Z0-9._:-]{1,150}$/),
  title: text,
  completedModules: z.array(text).min(1).max(50),
  completed: z.boolean(),
});
export function courseProgress(input: z.infer<typeof progress>) {
  const data = progress.parse(input);
  const modules = [...new Set(data.completedModules)].sort();
  return proposal.parse({
    sourceKind: data.provider,
    externalId: data.courseId,
    title: data.title,
    skills: skillsIn(modules.join("\n")),
    metadata: { modules, completed: data.completed },
  });
}
