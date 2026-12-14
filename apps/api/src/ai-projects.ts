import type { StoredAiProject } from "@northstar/db";
import {
  AddAiProjectInput,
  AI_PROJECT_PROVIDERS,
  AI_PROJECT_STATUSES,
  AiProjectSyncSnapshot,
  normalizeArtifactUrl,
} from "@northstar/domain";
import { z } from "zod";
import type { LinkSnapshot } from "./ai-project-fetch.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Grow endpoints for tracking Claude Artifacts and any AI project link:
// - Session routes for /grow: list, add (with automatic link fetch), sync-now, remove
// - Extension route POST /growth/project-sync for live browser title & progress auto-sync
// Progress is always read-only and synced from the project itself — never manually edited.

export type AiProjectPorts = {
  list: () => Promise<StoredAiProject[]>;
  sync: (
    snapshot: z.infer<typeof AiProjectSyncSnapshot>,
    options?: { restoreRemoved: true },
  ) => Promise<
    | { ok: true; project: StoredAiProject; created: boolean }
    | { ok: false; error: { kind: "InvalidUrl" | "Removed" } }
  >;
  remove: (projectId: string) => Promise<{ ok: true } | { ok: false; error: { kind: "NotFound" } }>;
  fetchLink?: (url: string) => Promise<LinkSnapshot | null>;
  refreshCareerDna?: () => Promise<boolean>;
};

const AiProjectView = z.object({
  id: z.string(),
  provider: z.enum(AI_PROJECT_PROVIDERS),
  projectUrl: z.string(),
  title: z.string(),
  trackKey: z.string(),
  status: z.enum(AI_PROJECT_STATUSES),
  percent: z.number().int().min(0).max(100),
  completedItems: z.number().int().min(0).nullable(),
  totalItems: z.number().int().min(0).nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const SyncProjectOutput = z.object({
  synced: z.literal(true),
  title: z.string(),
  percent: z.number().int().min(0).max(100),
  completedItems: z.number().int().min(0).nullable(),
  totalItems: z.number().int().min(0).nullable(),
  created: z.boolean(),
});

const serialize = (p: StoredAiProject): z.infer<typeof AiProjectView> => ({
  ...p,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

export function aiProjectEndpoints(ports: AiProjectPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/growth/projects",
    auth: "session",
    input: z.object({}),
    output: z.object({ projects: z.array(AiProjectView) }),
    handler: async () => {
      try {
        const projects = await ports.list();
        return { ok: true, body: { projects: projects.map(serialize) } };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const add = endpoint({
    method: "POST",
    path: "/growth/projects",
    auth: "session",
    input: AddAiProjectInput,
    output: z.object({
      project: AiProjectView,
      created: z.boolean(),
      syncedFromLink: z.boolean(),
    }),
    handler: async (input) => {
      try {
        const normalizedUrl = normalizeArtifactUrl(input.projectUrl);
        if (!normalizedUrl) return { ok: false, status: 400, error: "invalid_url" };
        const fetched = ports.fetchLink ? await ports.fetchLink(normalizedUrl) : null;
        const r = await ports.sync(
          {
            projectUrl: normalizedUrl,
            title: input.title ?? fetched?.title ?? null,
            completedItems: fetched?.completedItems ?? null,
            totalItems: fetched?.totalItems ?? null,
            percent: fetched?.percent ?? null,
            notes: input.notes ?? null,
          },
          { restoreRemoved: true },
        );
        if (!r.ok)
          return {
            ok: false,
            status: r.error.kind === "Removed" ? 409 : 400,
            error: r.error.kind === "Removed" ? "project_removed" : "invalid_url",
          };
        const syncedFromLink = Boolean(
          fetched &&
            (fetched.title !== null || fetched.totalItems !== null || fetched.percent !== null),
        );
        if (ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return {
          ok: true,
          body: { project: serialize(r.project), created: r.created, syncedFromLink },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const refresh = endpoint({
    method: "POST",
    path: "/growth/projects/sync",
    auth: "session",
    input: z.object({ projectId: z.uuid() }),
    output: z.object({
      project: AiProjectView,
      syncedFromLink: z.boolean(),
    }),
    handler: async ({ projectId }) => {
      try {
        const existing = (await ports.list()).find((p) => p.id === projectId);
        if (!existing) return { ok: false, status: 404, error: "not_found" };
        const fetched = ports.fetchLink ? await ports.fetchLink(existing.projectUrl) : null;
        if (!fetched) {
          return {
            ok: true,
            body: { project: serialize(existing), syncedFromLink: false },
          };
        }
        const r = await ports.sync({
          projectUrl: existing.projectUrl,
          title: fetched.title,
          completedItems: fetched.completedItems,
          totalItems: fetched.totalItems,
          percent: fetched.percent,
        });
        if (!r.ok)
          return {
            ok: false,
            status: r.error.kind === "Removed" ? 409 : 400,
            error: r.error.kind === "Removed" ? "project_removed" : "invalid_url",
          };
        if (ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return {
          ok: true,
          body: { project: serialize(r.project), syncedFromLink: true },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const sync = endpoint({
    method: "POST",
    path: "/growth/project-sync",
    auth: "extension",
    input: AiProjectSyncSnapshot,
    output: SyncProjectOutput,
    handler: async (snapshot) => {
      try {
        const r = await ports.sync(snapshot);
        if (!r.ok)
          return {
            ok: false,
            status: r.error.kind === "Removed" ? 409 : 400,
            error: r.error.kind === "Removed" ? "project_removed" : "invalid_url",
          };
        if (ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return {
          ok: true,
          body: {
            synced: true as const,
            title: r.project.title,
            percent: r.project.percent,
            completedItems: r.project.completedItems,
            totalItems: r.project.totalItems,
            created: r.created,
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const remove = endpoint({
    method: "POST",
    path: "/growth/projects/remove",
    auth: "session",
    input: z.object({ projectId: z.uuid() }),
    output: z.object({ removed: z.literal(true) }),
    handler: async ({ projectId }) => {
      try {
        const r = await ports.remove(projectId);
        if (!r.ok) return { ok: false, status: 404, error: "not_found" };
        if (ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return { ok: true, body: { removed: true as const } };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [list, add, refresh, sync, remove];
}
