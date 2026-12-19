import { GrowthStorageError, type StoredGitHubProject } from "@northstar/db";
import { GitHubSnapshot, GitHubUsername, githubRepository } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import type { GitHubRead } from "./github-project-fetch.js";

export type GitHubProjectPorts = {
  list: () => Promise<StoredGitHubProject[]>;
  read: (url: string, username: string | null) => Promise<GitHubRead>;
  save: (
    snapshot: GitHubSnapshot,
  ) => Promise<
    { ok: true; projectId: string; saved: boolean } | { ok: false; reason: "invalid" | "removed" }
  >;
  refresh: () => Promise<boolean>;
};
export function githubProjectEndpoints(ports: GitHubProjectPorts): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/growth/github",
      auth: "session",
      input: z.object({}),
      output: z.object({
        projects: z.array(
          GitHubSnapshot.safeExtend({
            projectId: z.uuid(),
            snapshotId: z.uuid(),
            savedAt: z.string().datetime(),
          }),
        ),
      }),
      handler: async () => {
        try {
          return { ok: true, body: { projects: await ports.list() } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/growth/github-sync",
      auth: "extension",
      input: z.object({
        repositoryUrl: z
          .string()
          .max(500)
          .refine((s) => githubRepository(s) !== null),
        username: GitHubUsername.optional(),
      }),
      output: z.object({
        synced: z.literal(true),
        statsOnly: z.boolean(),
        projectId: z.uuid(),
        attribution: GitHubSnapshot.shape.attribution,
        commits: z.number().int(),
        languages: z.array(z.string()),
        tools: z.array(z.string()).max(20).optional(),
        repositorySkillCount: z.number().int().min(0).max(80).optional(),
        cached: z.boolean(),
        careerDnaLater: z.boolean(),
      }),
      handler: async ({ repositoryUrl, username }, { span }) => {
        let stage = "project_history";
        try {
          // A new installation can reuse a previously selected login. Never
          // infer authorship from the owner of the repository being viewed.
          let login = username ?? null;
          if (!login) {
            const projects = await ports.list();
            const names = new Set(
              projects.flatMap((p) => (p.username ? [p.username.toLowerCase()] : [])),
            );
            const repo = githubRepository(repositoryUrl)?.url;
            login =
              projects.find((p) => p.repositoryUrl === repo)?.username ??
              (names.size === 1 ? ([...names][0] ?? null) : null);
          }
          stage = "github_read";
          const read = await ports.read(repositoryUrl, login);
          if (!read.ok)
            return {
              ok: false,
              status:
                read.reason === "rate_limit"
                  ? 429
                  : read.reason === "not_public"
                    ? 404
                    : read.reason === "invalid"
                      ? 400
                      : 503,
              error: read.reason === "unavailable" ? stage : read.reason,
            };
          stage = "project_save";
          // Only retry a transaction PostgreSQL has definitively aborted.
          // Reuse the verified snapshot without another public GitHub read.
          const saved = await ports.save(read.snapshot).catch((error: unknown) => {
            if (!(error instanceof GrowthStorageError) || error.issue !== "project_busy")
              throw error;
            span.setAttribute("github.save_retried", true);
            return ports.save(read.snapshot);
          });
          if (!saved.ok)
            return {
              ok: false,
              status: saved.reason === "removed" ? 409 : 400,
              error: saved.reason,
            };
          const tools = [...new Set(read.snapshot.commits.flatMap((c) => c.tools ?? []))]
            .sort()
            .slice(0, 20);
          const refreshed = await ports.refresh().catch(() => false);
          return {
            ok: true,
            body: {
              synced: true as const,
              statsOnly: read.snapshot.username === null,
              projectId: saved.projectId,
              attribution: read.snapshot.attribution,
              commits: read.snapshot.commits.length,
              languages: [...new Set(read.snapshot.commits.flatMap((c) => c.languages))]
                .sort()
                .slice(0, 20),
              ...(tools.length ? { tools } : {}),
              ...(read.snapshot.repositorySkills
                ? { repositorySkillCount: read.snapshot.repositorySkills.length }
                : {}),
              cached: read.cached,
              careerDnaLater: !refreshed,
            },
          };
        } catch (error) {
          span.setAttribute("github.failure_stage", stage);
          const issue = error instanceof GrowthStorageError ? error.issue : null;
          return { ok: false, status: 503, error: issue ?? stage };
        }
      },
    }),
  ];
}
