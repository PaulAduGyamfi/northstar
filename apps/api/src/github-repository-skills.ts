import {
  attributedSource,
  dependencySkills,
  detectSkills,
  type GitHubSnapshot,
  manifestFile,
  repositoryFileSkills,
  repositorySkillNames,
  skillName,
} from "@northstar/domain";
import { FetchRefused } from "@northstar/sources";
import { z } from "zod";
import { GitHubReadFailure, type PublicGitHub } from "./github-public.js";

type Skill = NonNullable<GitHubSnapshot["repositorySkills"]>[number];
type Source = Skill["sources"][number];
type Metadata = { description?: string | null; topics?: string[]; default_branch?: string };
const Tree = z.object({
  truncated: z.boolean().optional(),
  tree: z
    .array(
      z.object({
        type: z.string(),
        path: z.string().min(1).max(1024),
        mode: z.string().optional(),
        sha: z
          .string()
          .regex(/^[a-f0-9]{40}$/)
          .optional(),
      }),
    )
    .max(5000),
});
const BlobText = z.object({ encoding: z.literal("base64"), content: z.string().max(350000) });
function decode(body: unknown) {
  const blob = BlobText.parse(body);
  return Buffer.from(blob.content, "base64").toString("utf8");
}
const slug = (s: string) => s.toLowerCase().replace(/[._ -]/g, "");
const names = new Map(repositorySkillNames.map((name) => [slug(name), name]));
const labels = (raw: string) =>
  names.get(slug(skillName(raw))) ?? names.get(slug(skillName(raw.replace(/[-_]/g, " "))));
function tagNames(tag: string) {
  const exact = labels(tag);
  if (exact) return [exact];
  if (/^(?:no|non|without|not|example)[-_]/i.test(tag)) return [];
  return detectSkills(tag.replace(/[-_]/g, " ").replace(/^react\b/, "React"));
}
function prose(text: string) {
  // Ignore badge links, screenshots, fenced examples, comments and roadmap lines.
  return detectSkills(
    text
      .slice(0, 64000)
      .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|<!--[\s\S]*?(?:-->|$)/g, " ")
      .split("\n")
      .filter(
        (line) =>
          !/^\s*(?:[-*]\s*\[ \]|(?:roadmap|todo|planned|coming soon|see \[)\b)/i.test(line) &&
          !/\b(?:employers?|screenshots?|job postings?|competitors?)\b/i.test(line),
      )
      .map((line) => line.slice(0, 1000).replace(/<[^>]*>|!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)/g, " "))
      .map((line) => line.replace(/\breact\b(?!\s+to\b)/g, "React"))
      .join("\n"),
  );
}

// The client enforces the shared public hourly, host, byte and timeout limits.
// Optional discovery must never prevent saving an otherwise successful sync.
export async function repositorySkills(
  metadata: Metadata,
  languages: GitHubSnapshot["languages"],
  imports: Set<string>,
  request: PublicGitHub["request"],
  withinBudget: () => boolean,
) {
  const found = new Map<string, Set<Source>>();
  let partial = false;
  const add = (source: Source, values: Iterable<string>) => {
    for (const raw of values) {
      const name = labels(raw);
      if (!name) continue;
      const sources = found.get(name) ?? new Set<Source>();
      sources.add(source);
      found.set(name, sources);
    }
  };
  add(
    "languages",
    languages.map((l) => l.name),
  );
  add("imports", imports);
  add("description", prose(metadata.description ?? ""));
  add("topics", (metadata.topics ?? []).flatMap(tagNames));
  const manifests: { path: string; sha: string }[] = [];
  async function inspect(ref: string, prefix: string, recursive = true) {
    const tree = Tree.parse(await request(`/git/trees/${ref}${recursive ? "?recursive=1" : ""}`));
    if (tree.truncated) partial = true;
    for (const file of tree.tree) {
      const path = prefix + file.path;
      if (file.type !== "blob" || file.mode === "120000" || !attributedSource(path, 1)) continue;
      add("files", repositoryFileSkills(path));
      if (manifestFile(path) && file.sha) manifests.push({ path, sha: file.sha });
    }
    return tree.tree;
  }
  async function files() {
    try {
      await inspect("HEAD", "");
    } catch (error) {
      if (!(error instanceof FetchRefused && error.code === "too_large") || !withinBudget())
        throw error;
      // A large monorepo can exceed the per-response limit. Read the root
      // and sample bounded subtrees, still using only fixed paths and SHAs.
      const root = await inspect("HEAD", "", false);
      const dirs = root.filter(
        (f) => f.type === "tree" && f.sha && attributedSource(`${f.path}/`, 1),
      );
      const first = (path: string) =>
        /^(src|apps|packages|lib|backend|frontend|server|web)$/.test(path) ? 0 : 1;
      dirs.sort((a, b) => first(a.path) - first(b.path));
      if (dirs.length > 3 || !withinBudget()) partial = true;
      if (withinBudget())
        await Promise.all(
          dirs.slice(0, 3).map(async (f) => {
            if (f.sha)
              await inspect(f.sha, `${f.path}/`).catch(() => {
                partial = true;
              });
          }),
        );
    }
  }
  async function readme() {
    try {
      add("readme", prose(decode(await request("/readme"))));
    } catch (error) {
      if (!(error instanceof GitHubReadFailure && error.reason === "not_public")) throw error;
    }
  }
  async function tags() {
    const rows = z
      .array(z.object({ name: z.string().max(256) }))
      .max(30)
      .parse(await request("/tags?per_page=30"));
    add(
      "tags",
      rows.flatMap((t) => tagNames(t.name.replace(/[-_@]v?\d+(?:\.\d+)*$/i, ""))),
    );
  }
  if (metadata.default_branch && withinBudget()) {
    const responses = await Promise.allSettled([files(), readme(), tags()]);
    if (responses.some((r) => r.status === "rejected")) partial = true;
    // For a monorepo prefer application manifests over root tooling and examples.
    const priority = (path: string) =>
      /(?:^|\/)(?:web|api|frontend|backend|server|client|worker|mobile)\//i.test(path)
        ? 0
        : /(?:^|\/)(?:docs|examples?|demo|fixtures?)\//i.test(path)
          ? 2
          : 1;
    manifests.sort(
      (a, b) =>
        priority(a.path) - priority(b.path) ||
        a.path.split("/").length - b.path.split("/").length ||
        a.path.localeCompare(b.path, "en"),
    );
    if (manifests.length > 3) partial = true;
    await Promise.all(
      manifests.slice(0, 3).map(async (file) => {
        if (!withinBudget()) {
          partial = true;
          return;
        }
        try {
          add(
            "dependencies",
            dependencySkills(file.path, decode(await request(`/git/blobs/${file.sha}`))),
          );
        } catch {
          partial = true;
        }
      }),
    );
  } else partial = true;
  const order: Source[] = [
    "imports",
    "dependencies",
    "files",
    "languages",
    "topics",
    "tags",
    "description",
    "readme",
  ];
  const all = Array.from(found, ([name, sources]) => ({
    name,
    sources: order.filter((s) => sources.has(s)),
  })).sort((a, b) => b.sources.length - a.sources.length || a.name.localeCompare(b.name, "en"));
  return {
    repositorySkills: all.slice(0, 80),
    ...(partial || all.length > 80 ? { scanIncomplete: true } : {}),
  };
}
