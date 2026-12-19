import { lookup } from "node:dns/promises";
import {
  attributedSource,
  changedLanguage,
  changedTools,
  GitHubSnapshot,
  GitHubUsername,
  githubRepository,
  importedSkills,
} from "@northstar/domain";
import { type FetchDeps, FetchRefused } from "@northstar/sources";
import { z } from "zod";
import {
  createPublicGitHub,
  type PublicGitHub,
  type GitHubReadError as ReadError,
  GitHubReadFailure as ReadFailure,
} from "./github-public.js";
import { repositorySkills } from "./github-repository-skills.js";

export type GitHubRead =
  | { ok: true; snapshot: GitHubSnapshot; cached: boolean }
  | { ok: false; reason: "invalid" | ReadError };
const Metadata = z.object({
  private: z.literal(false),
  fork: z.boolean(),
  full_name: z.string(),
  stargazers_count: z.number().int().nonnegative(),
  forks_count: z.number().int().nonnegative(),
  pushed_at: z.string().datetime().nullable(),
  default_branch: z.string().min(1).max(1024).optional().catch(undefined),
  description: z.string().max(10000).nullable().optional().catch(undefined),
  topics: z.array(z.string().max(100)).max(50).optional().catch(undefined),
});
const Author = z.object({ login: z.string() }).nullable();
const Commit = z.object({ sha: z.string().regex(/^[a-f\d]{40}$/), author: Author });
const Details = Commit.extend({
  parents: z.array(z.object({ sha: z.string() })).max(20),
  files: z
    .array(
      z.object({
        filename: z.string().max(1024),
        additions: z.number().int().nonnegative(),
        status: z.string().optional(),
        patch: z
          .string()
          .max(128 * 1024)
          .optional()
          .catch(undefined),
      }),
    )
    .max(300),
});

// Some resolvers stall on combined A/AAAA queries. Keep both families and let
// safeFetch validate all returned addresses under its existing DNS deadline.
export async function resolveGitHubHost(
  host: string,
  query: (host: string, family: 4 | 6) => Promise<{ address: string }[]> = (name, family) =>
    lookup(name, { all: true, family }),
) {
  const addresses = await Promise.all(
    ([4, 6] as const).map(async (family) => {
      try {
        return await query(host, family);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOTFOUND") return [];
        throw error;
      }
    }),
  );
  return addresses.flat().map((a) => a.address);
}

// Public reads only. The local extension key, cookies and private page content never enter this
// reader. Requests go through the shared public client (github-public.ts), so a profile read
// (NS-530) spends the same hourly budget when bin.ts passes one `api` to both.
export function createGitHubReader(
  deps: FetchDeps,
  now: () => number = Date.now,
  api: PublicGitHub = createPublicGitHub(deps, now),
) {
  const cache = new Map<string, { until: number; value: Promise<GitHubRead> }>();
  const request = api.request;
  async function load(
    url: string,
    username: string | null,
    milestone?: string,
  ): Promise<GitHubRead> {
    const repository = githubRepository(url);
    if (!repository || (username !== null && !GitHubUsername.safeParse(username).success))
      return { ok: false, reason: "invalid" };
    const base = `/repos/${repository.owner}/${repository.repo}`;
    // One retry per sync, sharing the same public request budget. A retry
    // rechecks DNS and redirects and only repeats the failed GET.
    let retried = false;
    const started = now();
    async function json(path: string): Promise<unknown> {
      try {
        return await request(path);
      } catch (error) {
        const transient =
          error instanceof FetchRefused
            ? error.code === "not_found"
            : error instanceof ReadFailure
              ? error.reason === "github_busy"
              : error instanceof TypeError ||
                (error instanceof Error && error.name === "TimeoutError");
        if (!transient) throw error;
        if (retried || now() - started >= 15000) {
          throw error instanceof ReadFailure ? error : new ReadFailure("github_network");
        }
        retried = true;
        return json(path);
      }
    }
    try {
      const metadata = Metadata.parse(await json(base));
      const canonical = githubRepository(`https://github.com/${metadata.full_name}`);
      if (!canonical) return { ok: false, reason: "not_public" };
      const canonicalPath = `/repos/${canonical.owner}/${canonical.repo}`;
      const languageMap = z
        .record(z.string().min(1).max(80), z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
        .parse(await json(`${canonicalPath}/languages`));
      const languages = Object.entries(languageMap)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 20)
        .map(([name, bytes]) => ({ name, bytes }));
      const commits: GitHubSnapshot["commits"] = [];
      const imports = new Set<string>();
      let attribution: GitHubSnapshot["attribution"] = metadata.fork ? "fork" : "none";
      if (!metadata.fork && username) {
        try {
          // Explicit selections bypass the recent-commit window. Always
          // verify author and SHA again on the commit detail response.
          const [kind, ref] = milestone?.split("/") ?? [];
          const recent =
            kind === "commit"
              ? [{ sha: ref ?? "", author: { login: username } }]
              : kind === "pull"
                ? z
                    .array(Commit)
                    .max(100)
                    .parse(await json(`${canonicalPath}/pulls/${ref}/commits?per_page=100`))
                : z
                    .array(Commit)
                    .max(2)
                    .parse(
                      await json(
                        `${canonicalPath}/commits?author=${encodeURIComponent(username)}&per_page=2`,
                      ),
                    );
          let inspected = 0;
          for (const commit of recent) {
            if (commit.author?.login.toLowerCase() !== username.toLowerCase()) continue;
            if (inspected++ >= 5 || commits.length >= 2) break;
            const detail = Details.parse(
              await json(`${canonicalPath}/commits/${commit.sha}?per_page=100`),
            );
            if (
              detail.sha !== commit.sha ||
              detail.author?.login.toLowerCase() !== username.toLowerCase() ||
              detail.parents.length > 1
            )
              continue;
            const files = detail.files.filter(
              (f) =>
                f.status === undefined ||
                ["added", "modified", "renamed", "changed"].includes(f.status),
            );
            const used = files.flatMap((f) => {
              const name = changedLanguage(f.filename, f.additions);
              return name ? [name] : [];
            });
            const tools = files.flatMap((f) => changedTools(f.filename, f.additions));
            for (const file of files) {
              if (!file.patch || !attributedSource(file.filename, file.additions)) continue;
              for (const name of importedSkills(file.filename, file.patch)) {
                tools.push(name);
                imports.add(name);
              }
            }
            if (kind === "pull" && !used.length && !tools.length) continue;
            commits.push({
              sha: commit.sha,
              languages: [...new Set(used)].sort().slice(0, 20),
              ...(tools.length ? { tools: [...new Set(tools)].sort().slice(0, 20) } : {}),
            });
          }
          attribution = commits.length > 0 ? "matched" : "none";
        } catch {
          attribution = "unavailable";
          commits.length = 0;
          imports.clear();
        }
      }
      // An unrelated selection must not replace earlier project evidence.
      if (milestone && attribution !== "matched")
        return { ok: false, reason: attribution === "unavailable" ? "github_response" : "invalid" };
      const discovery = metadata.fork
        ? {}
        : await repositorySkills(
            metadata,
            languages,
            imports,
            (path) => request(canonicalPath + path),
            () => now() - started < 19000,
          );
      const snapshot = GitHubSnapshot.parse({
        repositoryUrl: canonical.url,
        username: username?.toLowerCase() ?? null,
        fork: metadata.fork,
        stars: metadata.stargazers_count,
        forks: metadata.forks_count,
        pushedAt: metadata.pushed_at,
        languages,
        commits,
        attribution,
        ...discovery,
      });
      return { ok: true, snapshot, cached: false };
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof ReadFailure
            ? error.reason
            : error instanceof SyntaxError || error instanceof z.ZodError
              ? "github_response"
              : "unavailable",
      };
    }
  }
  return async (url: string, username: string | null): Promise<GitHubRead> => {
    username = username?.trim() ?? null;
    const repo = githubRepository(url);
    if (!repo || (username !== null && !GitHubUsername.safeParse(username).success))
      return { ok: false, reason: "invalid" };
    const milestone = /^\/[^/]+\/[^/]+\/(commit\/[a-f0-9]{40}|pull\/[1-9]\d{0,11})\/?$/i
      .exec(new URL(url).pathname)?.[1]
      ?.toLowerCase();
    if (milestone && !username) return { ok: false, reason: "invalid" };
    const key = `${repo.url}:${milestone ?? ""}:${username?.toLowerCase() ?? ""}`;
    const existing = cache.get(key);
    if (existing && existing.until > now()) {
      const result = await existing.value;
      return result.ok ? { ...result, cached: true } : result;
    }
    if (cache.size >= 100) cache.delete(cache.keys().next().value ?? "");
    const entry = { until: now() + 300_000, value: load(repo.url, username, milestone) };
    cache.set(key, entry);
    const result = await entry.value;
    if (!result.ok && (result.reason === "rate_limit" || result.reason === "not_public")) {
      entry.until = now() + 60_000;
    } else if (
      (!result.ok || result.snapshot.attribution === "unavailable") &&
      cache.get(key) === entry
    ) {
      // Don't replay transient errors or incomplete attribution on a manual retry.
      cache.delete(key);
    }
    return result;
  };
}
