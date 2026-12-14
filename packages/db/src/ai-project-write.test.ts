import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAiProject,
  readAiProjects,
  removeAiProject,
  syncAiProject,
  updateAiProject,
} from "./ai-project-write.js";
import type { Db } from "./db.js";
import { readCheckIns, readGrowthTracks } from "./growth-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

const T1 = new Date("2026-12-13T18:00:00Z");
const T2 = new Date("2026-12-13T19:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "discovered");
  candidateId = CandidateId.parse(seeded.candidateId);
});

afterEach(async () => {
  await close();
});

describe("AI project link tracking in Grow", () => {
  it("adds a Claude artifact link, syncs a growth track, updates progress, and removes cleanly", async () => {
    const added = await addAiProject(db, {
      candidateId,
      projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
      title: "RAG Study Visualizer",
      notes: "Interactive retrieval benchmark dashboard",
      now: T1,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.created).toBe(true);
    expect(added.project.provider).toBe("claude");
    expect(added.project.projectUrl).toBe("https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ");
    expect(added.project.percent).toBe(0);

    // Linked growth track was created automatically.
    let tracks = await readGrowthTracks(db, candidateId);
    expect(tracks?.tracks).toHaveLength(1);
    expect(tracks?.tracks[0]?.key).toBe(added.project.trackKey);
    expect(tracks?.tracks[0]?.type).toBe("project");

    // Domain events never carry URLs, titles or notes.
    const events = await db.select().from(domainEvent);
    const addedEvent = events.find((e) => e.type === "growth.project_added");
    expect(addedEvent).toBeDefined();
    expect(JSON.stringify(addedEvent?.payload)).not.toContain("claude.ai");
    expect(JSON.stringify(addedEvent?.payload)).not.toContain("RAG");

    // Bump progress to 100% -> marks both project and track Done, logs check-in.
    const updated = await updateAiProject(db, {
      candidateId,
      projectId: added.project.id,
      percent: 100,
      now: T2,
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.project.status).toBe("done");
    expect(updated.project.percent).toBe(100);

    tracks = await readGrowthTracks(db, candidateId);
    expect(tracks?.tracks[0]?.status).toBe("done");

    const checkIns = await readCheckIns(db, candidateId, new Date("2026-12-12T00:00:00Z"));
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]?.percent).toBe(100);

    // Removing deletes the project and removes its linked growth track.
    const removed = await removeAiProject(db, {
      candidateId,
      projectId: added.project.id,
      now: T2,
    });
    expect(removed).toEqual({ ok: true });
    expect(await readAiProjects(db, candidateId)).toEqual([]);
    expect((await readGrowthTracks(db, candidateId))?.tracks).toEqual([]);
  });

  it("auto-syncs title and item progress from the browser extension without losing existing progress", async () => {
    const first = await syncAiProject(db, {
      candidateId,
      snapshot: {
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
        title: "Distributed Systems Study Plan",
        completedItems: 4,
        totalItems: 10,
      },
      now: T1,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.created).toBe(true);
    expect(first.project.title).toBe("Distributed Systems Study Plan");
    expect(first.project.percent).toBe(40);
    expect(first.project.completedItems).toBe(4);
    expect(first.project.totalItems).toBe(10);

    // Syncing again with generic title and no progress preserves real title and progress.
    const noProgress = await syncAiProject(db, {
      candidateId,
      snapshot: {
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
        title: "Claude",
      },
      now: T2,
    });
    expect(noProgress.ok).toBe(true);
    if (!noProgress.ok) return;
    expect(noProgress.created).toBe(false);
    expect(noProgress.project.title).toBe("Distributed Systems Study Plan");
    expect(noProgress.project.percent).toBe(40);
  });
});

describe("removal intent", () => {
  const snapshot = {
    projectUrl: "https://claude.ai/artifact/example-project",
    title: "Example project",
    percent: 40,
  };

  it("ignores late normalized snapshots, keeps history, and lets explicit Add restore", async () => {
    const added = await syncAiProject(db, { candidateId, snapshot, now: T1 });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const history = await readCheckIns(db, candidateId, new Date("2026-12-12"));
    await removeAiProject(db, { candidateId, projectId: added.project.id, now: T2 });
    expect(
      await syncAiProject(db, {
        candidateId,
        snapshot: { ...snapshot, projectUrl: `${snapshot.projectUrl}#no_universal_links` },
      }),
    ).toEqual({ ok: false, error: { kind: "Removed" } });
    expect(await readAiProjects(db, candidateId)).toEqual([]);
    expect((await readGrowthTracks(db, candidateId))?.tracks).toEqual([]);
    expect(await readCheckIns(db, candidateId, new Date("2026-12-12"))).toEqual(history);
    const other = await seedApplication(db, "discovered");
    expect(
      (await syncAiProject(db, { candidateId: CandidateId.parse(other.candidateId), snapshot })).ok,
    ).toBe(true);
    const unrelated = await syncAiProject(db, {
      candidateId,
      snapshot: { ...snapshot, projectUrl: "https://claude.ai/artifact/another-example" },
    });
    expect(unrelated.ok).toBe(true);
    const restored = await syncAiProject(db, { candidateId, snapshot, restoreRemoved: true });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.project.trackKey).not.toBe(added.project.trackKey);
    expect(await readAiProjects(db, candidateId)).toHaveLength(2);
    expect((await syncAiProject(db, { candidateId, snapshot })).ok).toBe(true);
  });

  it.each([true, false])(
    "a concurrent sync and remove leave no project or linked track (remove first: %s)",
    async (removeFirst) => {
      const added = await addAiProject(db, { candidateId, projectUrl: snapshot.projectUrl });
      if (!added.ok) throw new Error("fixture failed");
      const remove = () => removeAiProject(db, { candidateId, projectId: added.project.id });
      const sync = () => syncAiProject(db, { candidateId, snapshot });
      await Promise.all(removeFirst ? [remove(), sync()] : [sync(), remove()]);
      expect(await readAiProjects(db, candidateId)).toEqual([]);
      expect((await readGrowthTracks(db, candidateId))?.tracks).toEqual([]);
      expect(await syncAiProject(db, { candidateId, snapshot })).toEqual({
        ok: false,
        error: { kind: "Removed" },
      });
    },
  );
});
