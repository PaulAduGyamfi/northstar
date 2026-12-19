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
// Derive snapshot allowlists from the detectors. GitHub-supplied strings never become tool names.
const languageByExtension = new Map(
  Object.entries({
    ts: "TypeScript",
    tsx: "TypeScript",
    mts: "TypeScript",
    cts: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    mjs: "JavaScript",
    cjs: "JavaScript",
    html: "HTML",
    htm: "HTML",
    css: "CSS",
    sass: "Sass",
    scss: "Sass",
    less: "Less",
    py: "Python",
    pyw: "Python",
    pyi: "Python",
    go: "Go",
    rs: "Rust",
    java: "Java",
    cs: "C#",
    fs: "F#",
    fsx: "F#",
    c: "C",
    cpp: "C++",
    cc: "C++",
    cxx: "C++",
    hpp: "C++",
    hxx: "C++",
    rb: "Ruby",
    php: "PHP",
    swift: "Swift",
    kt: "Kotlin",
    kts: "Kotlin",
    dart: "Dart",
    scala: "Scala",
    ex: "Elixir",
    exs: "Elixir",
    erl: "Erlang",
    hs: "Haskell",
    lua: "Lua",
    r: "R",
    jl: "Julia",
    sql: "SQL",
    graphql: "GraphQL",
    gql: "GraphQL",
    sh: "Shell",
    zsh: "Shell",
    bash: "Bash",
    ps1: "PowerShell",
    psm1: "PowerShell",
    hcl: "HCL",
    tf: "HCL",
  } as const),
);
const CodeLanguage = z.enum([...new Set(languageByExtension.values())]);

// Only distinctive source formats, configuration names and workflow paths count.
// A .tsx file alone cannot tell us which framework was used.
const toolFiles = [
  ["Docker", /(?:^|\/)(?:(?:[^/]+\.)?Dockerfile|\.dockerignore|(?:docker-)?compose\.ya?ml)$/],
  ["GitHub Actions", /^\.github\/workflows\/[^/]+\.ya?ml$/],
  ["GitLab CI", /^\.gitlab-ci\.yml$/],
  ["Jenkins", /(?:^|\/)Jenkinsfile$/],
  ["Ansible", /(?:^|\/)ansible\.cfg$/],
  ["Terraform", /(?:^|\/)[^/]+\.(?:tf|tfvars)(?:\.json)?$/],
  ["Maven", /(?:^|\/)pom\.xml$/],
  ["Gradle", /(?:^|\/)(?:build|settings)\.gradle(?:\.kts)?$/],
  ["Vue.js", /(?:^|\/)(?:[^/]+\.vue|vue\.config\.js)$/],
  ["Svelte", /(?:^|\/)(?:[^/]+\.svelte|svelte\.config\.js)$/],
  ["Angular", /(?:^|\/)angular\.json$/],
  ["Next.js", /(?:^|\/)next\.config\.(?:m?js|ts)$/],
  ["Vite", /(?:^|\/)vite\.config\.[mc]?[jt]s$/],
  ["Webpack", /(?:^|\/)webpack\.config\.[mc]?[jt]s$/],
  ["Tailwind CSS", /(?:^|\/)tailwind\.config\.[mc]?[jt]s$/],
  ["Playwright", /(?:^|\/)playwright\.config\.[mc]?[jt]s$/],
  ["Jest", /(?:^|\/)jest\.config\.(?:[mc]?[jt]s|json)$/],
  ["Vitest", /(?:^|\/)vitest\.config\.[mc]?[jt]s$/],
  ["Cypress", /(?:^|\/)cypress\.config\.[mc]?[jt]s$/],
  ["pytest", /(?:^|\/)\.?pytest\.ini$/],
] as const;
const ProjectTool = z.enum(toolFiles.map(([name]) => name));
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
          tools: z.array(ProjectTool).max(20).optional(),
        }),
      )
      .max(2),
    attribution: z.enum(["matched", "none", "unavailable", "fork"]),
  })
  .refine((s) => s.username !== null || (s.commits.length === 0 && s.attribution !== "matched"));
export type GitHubSnapshot = z.infer<typeof GitHubSnapshot>;

// Filenames are transient metadata, not source code or a proficiency rating. Ignore generated,
// vendored and removed-only changes; a language share for the whole repo says nothing about its author.
const ignoredPaths = [
  /(?:^|\/)(?:node_modules|vendor(?:s|ed)?|third[_-]?party|\.venv|\.yarn|\.terraform)\//i,
  /(?:^|\/)(?:dist|build|out|obj|target|coverage|\.next|\.nuxt|\.svelte-kit)\//i,
  /(?:^|\/)(?:gen|generated(?:-sources)?|__generated__)\//i,
  /(?:^|[._/-])(?:min|generated|gen|pb|pb2|pb2_grpc)\./i,
  /(?:\.g\.(?:cs|dart)|\.designer\.cs|\.freezed\.dart|\bnext-env\.d\.ts)$/i,
];
function attributedSource(filename: string, additions: number): boolean {
  return (
    Number.isSafeInteger(additions) &&
    additions > 0 &&
    !ignoredPaths.some((pattern) => pattern.test(filename))
  );
}

export function changedLanguage(
  filename: string,
  additions: number,
): z.infer<typeof CodeLanguage> | null {
  if (!attributedSource(filename, additions)) return null;
  const basename = filename.split("/").at(-1) ?? "";
  const dot = basename.lastIndexOf(".");
  return dot > 0 ? (languageByExtension.get(basename.slice(dot + 1).toLowerCase()) ?? null) : null;
}

export function changedTools(filename: string, additions: number): z.infer<typeof ProjectTool>[] {
  if (!attributedSource(filename, additions)) return [];
  return toolFiles.flatMap(([name, pattern]) => (pattern.test(filename) ? [name] : []));
}
