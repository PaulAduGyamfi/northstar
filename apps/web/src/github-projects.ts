import { z } from "zod";

const RepositoryUrl = z.string().regex(/^https:\/\/github\.com\/[a-z\d-]+\/[a-z\d_.-]+$/);
export const projectSkillSources = {
  files: "Files",
  languages: "GitHub languages",
  readme: "README",
  description: "Description",
  topics: "Topics",
  tags: "Tags",
  dependencies: "Dependencies",
  imports: "Code imports",
};
const sources = Object.keys(projectSkillSources) as (keyof typeof projectSkillSources)[];
const RepositorySkill = z.object({
  name: z.string().trim().min(1).max(80),
  sources: z.array(z.enum(sources)).min(1).max(sources.length),
});
export type RepositorySkill = z.infer<typeof RepositorySkill>;

export const GitHubProjectsBody = z.object({
  projects: z
    .array(
      z.object({
        projectId: z.uuid(),
        snapshotId: z.uuid(),
        savedAt: z.string().datetime(),
        repositoryUrl: RepositoryUrl,
        username: z.string().max(39).nullable(),
        fork: z.boolean(),
        stars: z.number().int().nonnegative(),
        forks: z.number().int().nonnegative(),
        pushedAt: z.string().datetime().nullable(),
        repositorySkills: z.array(RepositorySkill).max(80).optional(),
        scanIncomplete: z.boolean().optional(),
        languages: z
          .array(z.object({ name: z.string().max(80), bytes: z.number().int().positive() }))
          .max(20),
        commits: z
          .array(
            z.object({
              sha: z.string().regex(/^[a-f\d]{40}$/),
              languages: z.array(z.string().max(80)).max(20),
              tools: z.array(z.string().max(80)).max(20).optional(),
            }),
          )
          .max(2),
        attribution: z.enum(["matched", "none", "unavailable", "fork"]),
      }),
    )
    .max(50),
});
export type GitHubProject = z.infer<typeof GitHubProjectsBody>["projects"][number];
export function githubEvidenceLine(project: GitHubProject): string {
  if (project.fork || project.attribution === "fork")
    return "This project is a fork. No skill evidence added.";
  if (!project.username)
    return "Choose your own GitHub profile in the extension to link your work.";
  if (project.attribution === "unavailable")
    return "We could not check your code changes. Sync again later.";
  if (project.attribution === "none")
    return `No recent changes linked to ${project.username} were found in this check.`;
  const languages = [
    ...new Set(project.commits.flatMap((c) => [...c.languages, ...(c.tools ?? [])])),
  ].sort();
  return languages.length
    ? `GitHub links ${languages.join(", ")} changes to ${project.username}.`
    : "We found no languages or tools in your code changes.";
}
