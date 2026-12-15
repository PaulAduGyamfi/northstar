import { z } from "zod";

export const GitHubUsername = z
  .string()
  .trim()
  .regex(/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i);
const RepositoryName = /^[a-z\d_.-]{1,100}$/i;
export function githubRepository(raw: string): { owner: string; repo: string; url: string } | null {
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.port ||
      url.username ||
      url.password
    )
      return null;
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, "");
    if (
      !owner ||
      !GitHubUsername.safeParse(owner).success ||
      !repo ||
      !RepositoryName.test(repo) ||
      repo === "." ||
      repo === ".."
    )
      return null;
    return {
      owner: owner.toLowerCase(),
      repo: repo.toLowerCase(),
      url: `https://github.com/${owner.toLowerCase()}/${repo.toLowerCase()}`,
    };
  } catch {
    return null;
  }
}

const CleanName = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const CodeLanguage = z.enum([
  "TypeScript",
  "JavaScript",
  "Python",
  "Go",
  "Rust",
  "Java",
  "C#",
  "C",
  "C++",
  "Ruby",
  "PHP",
  "Swift",
  "Kotlin",
  "Scala",
  "SQL",
  "Shell",
]);
export const GitHubSnapshot = z
  .object({
    repositoryUrl: z.string().refine((s) => githubRepository(s)?.url === s),
    username: GitHubUsername.nullable(),
    fork: z.boolean(),
    stars: z.number().int().min(0).max(1_000_000_000),
    forks: z.number().int().min(0).max(1_000_000_000),
    pushedAt: z.string().datetime().nullable(),
    languages: z
      .array(
        z.object({
          name: CleanName,
          bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        }),
      )
      .max(20),
    commits: z
      .array(
        z.object({
          sha: z.string().regex(/^[a-f\d]{40}$/),
          languages: z.array(CodeLanguage).max(20),
        }),
      )
      .max(2),
    attribution: z.enum(["matched", "none", "unavailable", "fork"]),
  })
  .refine((s) => s.username !== null || (s.commits.length === 0 && s.attribution !== "matched"));
export type GitHubSnapshot = z.infer<typeof GitHubSnapshot>;

const LANGUAGES: Record<string, z.infer<typeof CodeLanguage>> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  py: "Python",
  go: "Go",
  rs: "Rust",
  java: "Java",
  cs: "C#",
  c: "C",
  cpp: "C++",
  cc: "C++",
  rb: "Ruby",
  php: "PHP",
  swift: "Swift",
  kt: "Kotlin",
  scala: "Scala",
  sql: "SQL",
  sh: "Shell",
};
// Filenames are transient metadata, not source code or a proficiency rating. Ignore generated,
// vendored and removed-only changes; a language share for the whole repo says nothing about its author.
export function changedLanguage(
  filename: string,
  additions: number,
): z.infer<typeof CodeLanguage> | null {
  if (
    additions <= 0 ||
    /\.(min|generated|pb)\./i.test(filename) ||
    /(^|\/)(node_modules|vendor|dist|build|generated|\.next)\//i.test(filename)
  )
    return null;
  const extension = filename.split(".").at(-1)?.toLowerCase();
  return extension ? (LANGUAGES[extension] ?? null) : null;
}
