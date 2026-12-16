import { CandidateId, type GitHubSnapshot } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAiProject,
  readAiProjects,
  removeAiProject,
  updateAiProject,
} from "./ai-project-write.js";
import type { Db } from "./db.js";
import { readGitHubProjects, saveGitHubProject } from "./github-project-write.js";
import { readGrowthEvidence } from "./growth-evidence.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

const SNAPSHOT: GitHubSnapshot = {
  repositoryUrl: "https://github.com/example/project",
  username: "coder",
  fork: false,
  stars: 12,
  forks: 3,
  pushedAt: null,
  languages: [
    { name: "Python", bytes: 100 },
    { name: "TypeScript", bytes: 40 },
  ],
  commits: [{ sha: "a".repeat(40), languages: ["TypeScript"] }],
  attribution: "matched",
};
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});
afterEach(async () => close());
describe("public GitHub evidence storage and Career DNA read path", () => {
  it("keeps append-only snapshots idempotent, stable citations, and stats out of skill evidence", async () => {
    const first = await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
    expect(first).toMatchObject({ ok: true, saved: true });
    if (!first.ok) throw new Error("save failed");
    expect(await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).toEqual({
      ...first,
      saved: false,
    });
    let evidence = await readGrowthEvidence(db, candidateId);
    expect(evidence.find((e) => e.id === first.projectId)).toMatchObject({
      how: ["TypeScript"],
      quote: expect.stringContaining(`/commit/${"a".repeat(40)}`),
    });
    expect(evidence.find((e) => e.id === first.projectId)?.quote).not.toContain("Python");
    await saveGitHubProject(db, { candidateId, snapshot: { ...SNAPSHOT, stars: 13 } });
    expect((await readGitHubProjects(db, candidateId))[0]).toMatchObject({
      projectId: first.projectId,
      stars: 13,
    });
    await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
    expect((await readGitHubProjects(db, candidateId))[0]?.stars).toBe(12);
    const rows = await db.execute(sql`select count(*)::int as count from github_project_snapshot`);
    expect((rows as { rows: { count: number }[] }).rows[0]).toMatchObject({ count: 3 });
    await expect(
      db.execute(sql`update github_project_snapshot set content_sha256=${"0".repeat(64)}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from github_project_snapshot`)).rejects.toThrow();
    evidence = await readGrowthEvidence(db, candidateId);
    expect(evidence.filter((e) => e.id === first.projectId)).toHaveLength(1);
    const events = await db.select().from(domainEvent);
    expect(
      JSON.stringify(
        events.filter((e) => e.type === "growth.github_synced"),
        (_key, value) => (typeof value === "bigint" ? value.toString() : value),
      ),
    ).not.toContain("https://github.com");
    expect((await readAiProjects(db, candidateId))[0]?.percent).toBe(0);
  });
  it.each(["unavailable", "fork", "none"] as const)(
    "retains saved manual title, notes, completion and evidence on %s stats-only sync",
    async (attribution) => {
      const added = await addAiProject(db, {
        candidateId,
        projectUrl: SNAPSHOT.repositoryUrl,
        title: "My distributed cache",
        notes: "Built TTL and cache invalidation",
      });
      if (!added.ok) throw new Error("add failed");
      await updateAiProject(db, { candidateId, projectId: added.project.id, percent: 100 });
      const original = (await readGrowthEvidence(db, candidateId)).find(
        (e) => e.id === added.project.id,
      );
      await saveGitHubProject(db, {
        candidateId,
        snapshot: { ...SNAPSHOT, attribution, fork: attribution === "fork", commits: [] },
      });
      expect(
        (await readGrowthEvidence(db, candidateId)).find((e) => e.id === added.project.id),
      ).toEqual(original);
      expect((await readAiProjects(db, candidateId))[0]).toMatchObject({
        title: "My distributed cache",
        percent: 100,
        notes: "Built TTL and cache invalidation",
      });
      await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
      const enriched = (await readGrowthEvidence(db, candidateId)).filter(
        (e) => e.id === added.project.id,
      );
      expect(enriched).toHaveLength(1);
      expect(enriched[0]?.quote).toContain("Built TTL and cache invalidation");
      expect(enriched[0]?.how).toEqual(["TypeScript"]);
    },
  );
  it("keeps candidates isolated and respects project removal without deleting history", async () => {
    const first = await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
    if (!first.ok) throw new Error("save failed");
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect(await readGitHubProjects(db, other)).toEqual([]);
    expect(await readGrowthEvidence(db, other)).toEqual([]);
    await removeAiProject(db, { candidateId, projectId: first.projectId });
    expect(await readGitHubProjects(db, candidateId)).toEqual([]);
    expect((await readGrowthEvidence(db, candidateId)).some((e) => e.id === first.projectId)).toBe(
      false,
    );
    expect(await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).toEqual({
      ok: false,
      reason: "removed",
    });
    const rows = await db.execute(sql`select count(*)::int as count from github_project_snapshot`);
    expect((rows as { rows: { count: number }[] }).rows[0]).toMatchObject({ count: 1 });
  });
});

it("saves and reads a first stats-only sync as the runtime role", async () => {
  await db.execute(sql`set role northstar_app`);
  expect(await readGitHubProjects(db, candidateId)).toEqual([]);
  const snapshot = { ...SNAPSHOT, username: null, commits: [], attribution: "none" as const };
  expect(await saveGitHubProject(db, { candidateId, snapshot })).toMatchObject({
    ok: true,
    saved: true,
  });
  expect(await readGitHubProjects(db, candidateId)).toMatchObject([snapshot]);
});

it("reuses the linked project without editing Grow on repeat or changed GitHub evidence", async () => {
  const first = await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
  if (!first.ok) throw new Error("fixture failed");
  const before = await readAiProjects(db, candidateId);
  const events = await db.select().from(domainEvent);
  await db.execute(sql`revoke update on growth_ai_project from northstar_app`);
  try {
    await db.execute(sql`set role northstar_app`);
    expect(await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).toEqual({
      ...first,
      saved: false,
    });
    expect(await db.select().from(domainEvent)).toHaveLength(events.length);
    expect(
      await saveGitHubProject(db, { candidateId, snapshot: { ...SNAPSHOT, stars: 17 } }),
    ).toEqual(first);
    expect(await readAiProjects(db, candidateId)).toEqual(before);
    expect(await db.select().from(domainEvent)).toHaveLength(events.length + 1);
    expect((await readGitHubProjects(db, candidateId))[0]?.stars).toBe(17);
  } finally {
    await db.execute(sql`reset role`);
    await db.execute(sql`grant update on growth_ai_project to northstar_app`);
  }
});

it("reports a denied nested track write without leaking data or leaving a partial project", async () => {
  await db.execute(sql`revoke insert on growth_track from northstar_app`);
  try {
    await db.execute(sql`set role northstar_app`);
    await expect(saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).rejects.toMatchObject({
      message: "github.project_save failed",
      issue: "project_access",
    });
    expect(await readAiProjects(db, candidateId)).toEqual([]);
    expect(await readGitHubProjects(db, candidateId)).toEqual([]);
  } finally {
    await db.execute(sql`reset role`);
    await db.execute(sql`grant insert on growth_track to northstar_app`);
  }
});
