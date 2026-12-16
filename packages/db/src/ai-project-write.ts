import {
  type AiProjectProvider,
  type AiProjectStatus,
  type AiProjectSyncSnapshot,
  aiProjectCompletion,
  type CandidateId,
  defaultProjectTitle,
  detectProjectProvider,
  normalizeArtifactUrl,
  projectTrackKey,
} from "@northstar/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import { growthAiProject, growthAiProjectRemoval } from "./ai-project-schema.js";
import type { Db } from "./db.js";
import { GrowthStorageError } from "./growth-storage-error.js";
import {
  type GrowthTrackInput,
  readGrowthKeysEverUsed,
  readGrowthTracks,
  recordCheckIn,
  setGrowthTracks,
} from "./growth-write.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// Write & read path for tracked Claude Artifacts and AI project links in Grow (GRW-001, GRW-005).
// Keeps a linked `project` growth_track in sync and logs check-ins when progress advances.
// Events carry row ids, provider codes, status and percent only: never URLs, titles or notes.

export type StoredAiProject = {
  id: string;
  provider: AiProjectProvider;
  projectUrl: string;
  title: string;
  trackKey: string;
  status: AiProjectStatus;
  percent: number;
  completedItems: number | null;
  totalItems: number | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
};

async function guarded<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw new GrowthStorageError(name, error);
  }
}

const cleanText = (raw: string, max: number): string =>
  raw.replace(/\s+/g, " ").trim().slice(0, max).trim();

const toView = (row: typeof growthAiProject.$inferSelect): StoredAiProject => ({
  id: row.id,
  provider: row.provider as AiProjectProvider,
  projectUrl: row.projectUrl,
  title: row.title,
  trackKey: row.trackKey,
  status: row.status as AiProjectStatus,
  percent: row.percent,
  completedItems: row.completedItems,
  totalItems: row.totalItems,
  notes: row.notes,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export async function readAiProjects(db: Db, candidateId: CandidateId): Promise<StoredAiProject[]> {
  return guarded("growth.ai_project_read", async () => {
    const rows = await db
      .select()
      .from(growthAiProject)
      .where(eq(growthAiProject.candidateId, candidateId))
      .orderBy(desc(growthAiProject.updatedAt), desc(growthAiProject.createdAt));
    return rows.map(toView);
  });
}

async function addAiProjectLocked(
  db: Db,
  input: {
    candidateId: CandidateId;
    projectUrl: string;
    title?: string;
    notes?: string;
    percent?: number;
    now?: Date;
  },
): Promise<
  | { ok: true; project: StoredAiProject; created: boolean }
  | { ok: false; error: { kind: "InvalidUrl" } }
> {
  const normalizedUrl = normalizeArtifactUrl(input.projectUrl);
  if (!normalizedUrl) return { ok: false, error: { kind: "InvalidUrl" } };
  await db
    .delete(growthAiProjectRemoval)
    .where(
      and(
        eq(growthAiProjectRemoval.candidateId, input.candidateId),
        eq(growthAiProjectRemoval.projectUrl, normalizedUrl),
      ),
    );
  const now = input.now ?? new Date();
  const provider = detectProjectProvider(normalizedUrl);
  const resolvedTitle =
    (input.title ? cleanText(input.title, 120) : "") ||
    defaultProjectTitle(normalizedUrl, provider);
  const resolvedNotes = input.notes ? cleanText(input.notes, 300) || null : null;
  const percent = Math.max(0, Math.min(100, Math.round(input.percent ?? 0)));
  const status: AiProjectStatus = percent >= 100 ? "done" : "active";

  const [existing] = await guarded("growth.ai_project_lookup", () =>
    db
      .select()
      .from(growthAiProject)
      .where(
        and(
          eq(growthAiProject.candidateId, input.candidateId),
          eq(growthAiProject.projectUrl, normalizedUrl),
        ),
      )
      .limit(1),
  );

  if (existing) {
    const updatedTitle = input.title ? resolvedTitle : existing.title;
    const updatedNotes = input.notes !== undefined ? resolvedNotes : existing.notes;
    const updatedPercent = input.percent !== undefined ? percent : existing.percent;
    const updatedStatus: AiProjectStatus =
      updatedPercent >= 100 ? "done" : (existing.status as AiProjectStatus);
    const [row] = await guarded("growth.ai_project_update_existing", () =>
      db
        .update(growthAiProject)
        .set({
          title: updatedTitle,
          notes: updatedNotes,
          percent: updatedPercent,
          status: updatedStatus,
          updatedAt: now,
        })
        .where(
          and(
            eq(growthAiProject.id, existing.id),
            eq(growthAiProject.candidateId, input.candidateId),
          ),
        )
        .returning(),
    );
    if (!row) throw new Error("growth_ai_project update returned no row");
    await upsertLinkedTrack(db, input.candidateId, {
      key: existing.trackKey,
      name: updatedTitle,
      status: updatedStatus,
      goal: updatedNotes,
    });
    return { ok: true, project: toView(row), created: false };
  }

  const usedKeys = new Set(await readGrowthKeysEverUsed(db, input.candidateId));
  const trackKey = projectTrackKey(resolvedTitle, usedKeys);

  await upsertLinkedTrack(db, input.candidateId, {
    key: trackKey,
    name: resolvedTitle,
    status,
    goal: resolvedNotes,
  });

  const project = await guarded("growth.ai_project_add", () =>
    inSpan("growth.ai_project_add", { "northstar.growth.provider": provider }, (span) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .insert(growthAiProject)
          .values({
            candidateId: input.candidateId,
            provider,
            projectUrl: normalizedUrl,
            title: resolvedTitle,
            trackKey,
            status,
            percent,
            notes: resolvedNotes,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        if (!row) throw new Error("growth_ai_project insert returned no row");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `growth_ai_project:${row.id}`,
          type: "growth.project_added",
          actor: "user",
          reason: "Paul added an AI project to Grow",
          payload: { projectId: row.id, provider, percent, status },
          idempotencyKey: `growth-project-added:${row.id}`,
          at: now,
        });
        return toView(row);
      }),
    ),
  );

  if (percent > 0) {
    await recordCheckIn(db, {
      candidateId: input.candidateId,
      key: trackKey,
      minutes: 15,
      percent,
      idempotencyKey: `aiproj:${project.id.slice(0, 12)}:${percent}`,
      at: now,
    });
  }

  return { ok: true, project, created: true };
}

async function updateAiProjectLocked(
  db: Db,
  input: {
    candidateId: CandidateId;
    projectId: string;
    title?: string;
    status?: AiProjectStatus;
    percent?: number;
    notes?: string | null;
    now?: Date;
  },
): Promise<{ ok: true; project: StoredAiProject } | { ok: false; error: { kind: "NotFound" } }> {
  const now = input.now ?? new Date();
  const [existing] = await guarded("growth.ai_project_lookup", () =>
    db
      .select()
      .from(growthAiProject)
      .where(
        and(
          eq(growthAiProject.id, input.projectId),
          eq(growthAiProject.candidateId, input.candidateId),
        ),
      )
      .limit(1),
  );
  if (!existing) return { ok: false, error: { kind: "NotFound" } };

  const nextTitle = input.title ? cleanText(input.title, 120) || existing.title : existing.title;
  const nextNotes =
    input.notes === undefined
      ? existing.notes
      : input.notes === null
        ? null
        : cleanText(input.notes, 300) || null;
  let nextPercent =
    input.percent !== undefined
      ? Math.max(0, Math.min(100, Math.round(input.percent)))
      : existing.percent;
  let nextStatus: AiProjectStatus = input.status ?? (existing.status as AiProjectStatus);

  if (input.percent !== undefined && input.status === undefined) {
    nextStatus = nextPercent >= 100 ? "done" : nextStatus === "done" ? "active" : nextStatus;
  } else if (input.status === "done" && input.percent === undefined) {
    nextPercent = 100;
  }

  const project = await guarded("growth.ai_project_update", () =>
    inSpan(
      "growth.ai_project_update",
      { "northstar.growth.percent": nextPercent, "northstar.growth.status": nextStatus },
      (span) =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .update(growthAiProject)
            .set({
              title: nextTitle,
              notes: nextNotes,
              status: nextStatus,
              percent: nextPercent,
              updatedAt: now,
            })
            .where(
              and(
                eq(growthAiProject.id, existing.id),
                eq(growthAiProject.candidateId, input.candidateId),
              ),
            )
            .returning();
          if (!row) throw new Error("growth_ai_project update returned no row");
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `growth_ai_project:${row.id}`,
            type: "growth.project_updated",
            actor: "user",
            reason: "Paul updated an AI project",
            payload: { projectId: row.id, status: nextStatus, percent: nextPercent },
            idempotencyKey: `growth-project-updated:${row.id}:${nextStatus}:${nextPercent}:${now.getTime()}`,
            at: now,
          });
          return toView(row);
        }),
    ),
  );

  await upsertLinkedTrack(db, input.candidateId, {
    key: existing.trackKey,
    name: nextTitle,
    status: nextStatus,
    goal: nextNotes,
  });

  if (nextPercent > existing.percent) {
    await recordCheckIn(db, {
      candidateId: input.candidateId,
      key: existing.trackKey,
      minutes: 20,
      percent: nextPercent,
      idempotencyKey: `aiproj:${project.id.slice(0, 12)}:${nextPercent}:${now.getTime()}`,
      at: now,
    });
  }

  return { ok: true, project };
}

const GENERIC_TITLES = new Set(["claude", "claude artifact", "chatgpt", "gemini", "ai project"]);

const isMeaningfulTitle = (raw: string | null | undefined): raw is string => {
  if (!raw) return false;
  const clean = cleanText(raw, 120);
  if (clean.length < 2) return false;
  return !GENERIC_TITLES.has(clean.toLowerCase());
};

// Syncs a live snapshot from the Chrome extension (auto-sync on Claude Artifacts or manual
// popup sync on any AI project tab). Creates the project on first visit or updates its real
// title, item counts, percent, linked growth track, and check-ins as progress advances.
async function syncAiProjectLocked(
  db: Db,
  input: {
    candidateId: CandidateId;
    snapshot: AiProjectSyncSnapshot;
    restoreRemoved?: boolean;
    now?: Date;
  },
): Promise<
  | { ok: true; project: StoredAiProject; created: boolean }
  | { ok: false; error: { kind: "InvalidUrl" | "Removed" } }
> {
  const normalizedUrl = normalizeArtifactUrl(input.snapshot.projectUrl);
  if (!normalizedUrl) return { ok: false, error: { kind: "InvalidUrl" } };
  const removalKey = and(
    eq(growthAiProjectRemoval.candidateId, input.candidateId),
    eq(growthAiProjectRemoval.projectUrl, normalizedUrl),
  );
  if (input.restoreRemoved) {
    await db.delete(growthAiProjectRemoval).where(removalKey);
  } else {
    const [removed] = await db.select().from(growthAiProjectRemoval).where(removalKey).limit(1);
    if (removed) return { ok: false, error: { kind: "Removed" } };
  }
  const now = input.now ?? new Date();
  const provider = detectProjectProvider(normalizedUrl);
  const hasProgress =
    (input.snapshot.totalItems != null && input.snapshot.totalItems > 0) ||
    input.snapshot.percent != null;
  const completion = aiProjectCompletion(input.snapshot);
  const incomingTitle = isMeaningfulTitle(input.snapshot.title)
    ? cleanText(input.snapshot.title, 120)
    : null;
  const incomingNotes = input.snapshot.notes ? cleanText(input.snapshot.notes, 300) || null : null;

  const [existing] = await guarded("growth.ai_project_lookup", () =>
    db
      .select()
      .from(growthAiProject)
      .where(
        and(
          eq(growthAiProject.candidateId, input.candidateId),
          eq(growthAiProject.projectUrl, normalizedUrl),
        ),
      )
      .limit(1),
  );

  // A GitHub evidence sync only needs the stable project ID. The candidate
  // lock and removal check above still apply. Leave manual progress, the
  // linked track and the event log untouched when no project edit was sent.
  if (existing && provider === "github" && !hasProgress && !incomingTitle && !incomingNotes) {
    return { ok: true, project: toView(existing), created: false };
  }

  if (existing) {
    const nextTitle = incomingTitle ?? existing.title;
    const nextNotes = incomingNotes ?? existing.notes;
    const nextCompleted = hasProgress ? completion.completedItems : existing.completedItems;
    const nextTotal = hasProgress ? completion.totalItems : existing.totalItems;
    const nextPercent = hasProgress ? completion.percent : existing.percent;
    const nextStatus: AiProjectStatus =
      nextPercent >= 100
        ? "done"
        : existing.status === "done" && hasProgress
          ? "active"
          : (existing.status as AiProjectStatus);

    const project = await guarded("growth.ai_project_sync_update", () =>
      inSpan(
        "growth.ai_project_sync",
        { "northstar.growth.provider": provider, "northstar.growth.percent": nextPercent },
        (span) =>
          db.transaction(async (tx) => {
            const [row] = await tx
              .update(growthAiProject)
              .set({
                title: nextTitle,
                notes: nextNotes,
                completedItems: nextCompleted,
                totalItems: nextTotal,
                percent: nextPercent,
                status: nextStatus,
                updatedAt: now,
              })
              .where(
                and(
                  eq(growthAiProject.id, existing.id),
                  eq(growthAiProject.candidateId, input.candidateId),
                ),
              )
              .returning();
            if (!row) throw new Error("growth_ai_project sync update returned no row");
            await appendEvent(tx, span, {
              candidateId: input.candidateId,
              aggregate: `growth_ai_project:${row.id}`,
              type: "growth.project_synced",
              actor: "user",
              reason: "Synced AI project progress",
              payload: {
                projectId: row.id,
                provider,
                percent: nextPercent,
                completedItems: nextCompleted,
                totalItems: nextTotal,
                status: nextStatus,
              },
              idempotencyKey: `growth-project-sync:${row.id}:${nextCompleted ?? "n"}:${nextPercent}:${now.getTime()}`,
              at: now,
            });
            return toView(row);
          }),
      ),
    );

    await upsertLinkedTrack(db, input.candidateId, {
      key: existing.trackKey,
      name: nextTitle,
      status: nextStatus,
      goal: nextNotes,
    });

    const progressed =
      nextPercent > existing.percent ||
      (nextCompleted !== null && nextCompleted > (existing.completedItems ?? 0));
    if (progressed) {
      await recordCheckIn(db, {
        candidateId: input.candidateId,
        key: existing.trackKey,
        minutes: 15,
        percent: nextPercent,
        idempotencyKey: `aiproj:${project.id.slice(0, 12)}:${nextCompleted ?? 0}:${nextPercent}`,
        at: now,
      });
    }

    return { ok: true, project, created: false };
  }

  const resolvedTitle = incomingTitle ?? defaultProjectTitle(normalizedUrl, provider);
  const usedKeys = new Set(await readGrowthKeysEverUsed(db, input.candidateId));
  const trackKey = projectTrackKey(resolvedTitle, usedKeys);
  const status: AiProjectStatus = completion.percent >= 100 ? "done" : "active";

  await upsertLinkedTrack(db, input.candidateId, {
    key: trackKey,
    name: resolvedTitle,
    status,
    goal: incomingNotes,
  });

  const project = await guarded("growth.ai_project_sync_create", () =>
    inSpan(
      "growth.ai_project_sync",
      { "northstar.growth.provider": provider, "northstar.growth.percent": completion.percent },
      (span) =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(growthAiProject)
            .values({
              candidateId: input.candidateId,
              provider,
              projectUrl: normalizedUrl,
              title: resolvedTitle,
              trackKey,
              status,
              percent: completion.percent,
              completedItems: completion.completedItems,
              totalItems: completion.totalItems,
              notes: incomingNotes,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          if (!row) throw new Error("growth_ai_project sync insert returned no row");
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `growth_ai_project:${row.id}`,
            type: "growth.project_synced",
            actor: "user",
            reason: "Synced AI project progress",
            payload: {
              projectId: row.id,
              provider,
              percent: completion.percent,
              completedItems: completion.completedItems,
              totalItems: completion.totalItems,
              status,
            },
            idempotencyKey: `growth-project-sync:${row.id}:init:${now.getTime()}`,
            at: now,
          });
          return toView(row);
        }),
    ),
  );

  if (completion.percent > 0) {
    await recordCheckIn(db, {
      candidateId: input.candidateId,
      key: trackKey,
      minutes: 15,
      percent: completion.percent,
      idempotencyKey: `aiproj:${project.id.slice(0, 12)}:${completion.completedItems ?? 0}:${completion.percent}`,
      at: now,
    });
  }

  return { ok: true, project, created: true };
}

async function removeAiProjectLocked(
  db: Db,
  input: { candidateId: CandidateId; projectId: string; now?: Date },
): Promise<{ ok: true } | { ok: false; error: { kind: "NotFound" } }> {
  const now = input.now ?? new Date();
  const removed = await guarded("growth.ai_project_remove", () =>
    inSpan("growth.ai_project_remove", {}, (span) =>
      db.transaction(async (tx) => {
        const [deleted] = await tx
          .delete(growthAiProject)
          .where(
            and(
              eq(growthAiProject.id, input.projectId),
              eq(growthAiProject.candidateId, input.candidateId),
            ),
          )
          .returning({
            id: growthAiProject.id,
            trackKey: growthAiProject.trackKey,
            projectUrl: growthAiProject.projectUrl,
          });
        if (!deleted) return null;
        await tx
          .insert(growthAiProjectRemoval)
          .values({ candidateId: input.candidateId, projectUrl: deleted.projectUrl })
          .onConflictDoNothing();
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `growth_ai_project:${deleted.id}`,
          type: "growth.project_removed",
          actor: "user",
          reason: "Paul removed an AI project from Grow",
          payload: { projectId: deleted.id },
          idempotencyKey: `growth-project-removed:${deleted.id}`,
          at: now,
        });
        return deleted;
      }),
    ),
  );
  if (!removed) return { ok: false, error: { kind: "NotFound" } };

  const current = await readGrowthTracks(db, input.candidateId);
  if (current) {
    const remaining: GrowthTrackInput[] = current.tracks
      .filter((t) => t.key !== removed.trackKey)
      .map(({ lastTouchedAt: _omit, ...rest }) => rest);
    await setGrowthTracks(db, { candidateId: input.candidateId, tracks: remaining });
  }

  return { ok: true };
}

async function upsertLinkedTrack(
  db: Db,
  candidateId: CandidateId,
  track: { key: string; name: string; status: AiProjectStatus; goal: string | null },
): Promise<void> {
  const current = await readGrowthTracks(db, candidateId);
  const existing: GrowthTrackInput[] = (current?.tracks ?? []).map(
    ({ lastTouchedAt: _omit, ...rest }) => rest,
  );
  const idx = existing.findIndex((t) => t.key === track.key);
  const updated = [...existing];
  if (idx >= 0) {
    const prev = updated[idx];
    if (prev) {
      updated[idx] = {
        ...prev,
        name: track.name,
        status: track.status,
        ...(track.goal ? { goal: track.goal } : {}),
      };
    }
  } else {
    updated.push({
      key: track.key,
      name: track.name,
      type: "project",
      status: track.status,
      priority: 4,
      target: null,
      untouchedDays: 7,
      next: null,
      ...(track.goal ? { goal: track.goal } : {}),
    });
  }
  await setGrowthTracks(db, { candidateId, tracks: updated });
}

export function addAiProject(db: Db, input: Parameters<typeof addAiProjectLocked>[1]) {
  return db.transaction(async (tx) => {
    // Include project, linked track and check-ins in the same serialized mutation.
    await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
    return addAiProjectLocked(tx, input);
  });
}

export function updateAiProject(db: Db, input: Parameters<typeof updateAiProjectLocked>[1]) {
  return db.transaction(async (tx) => {
    // Include project, linked track and check-ins in the same serialized mutation.
    await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
    return updateAiProjectLocked(tx, input);
  });
}

export function syncAiProject(db: Db, input: Parameters<typeof syncAiProjectLocked>[1]) {
  return db.transaction(async (tx) => {
    // Include project, linked track and check-ins in the same serialized mutation.
    await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
    return syncAiProjectLocked(tx, input);
  });
}

export function removeAiProject(db: Db, input: Parameters<typeof removeAiProjectLocked>[1]) {
  return db.transaction(async (tx) => {
    // Include project, linked track and check-ins in the same serialized mutation.
    await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
    return removeAiProjectLocked(tx, input);
  });
}
