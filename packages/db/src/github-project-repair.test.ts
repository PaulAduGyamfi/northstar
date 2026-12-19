import { readFileSync } from "node:fs";
import { CandidateId, type GitHubSnapshot } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addAiProject, readAiProjects, removeAiProject } from "./ai-project-write.js";
import type { Db } from "./db.js";
import { readGitHubProjects, saveGitHubProject } from "./github-project-write.js";
import { readMigrationState, updatesWaiting } from "./migration-state.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

const SNAPSHOT: GitHubSnapshot = {
  repositoryUrl: "https://github.com/example/project",
  username: null,
  fork: false,
  stars: 2,
  forks: 0,
  pushedAt: null,
  languages: [],
  commits: [],
  attribution: "none",
};
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});
afterEach(async () => close());

// Exercise the actual repair against a fully journaled test database. Restarting the
// ordinary migrator alone would see no pending work on this database.
const repair = readFileSync(
  new URL("../migrations/0197_restore_project_sync.sql", import.meta.url),
  "utf8",
);

it("restores missing GitHub history without replacing a manual project or later snapshots", async () => {
  const project = await addAiProject(db, {
    candidateId,
    projectUrl: SNAPSHOT.repositoryUrl,
    title: "My project",
    notes: "Preserve this note",
  });
  if (!project.ok) throw new Error("fixture failed");
  const before = await readAiProjects(db, candidateId);
  await db.execute(sql`drop table github_project_snapshot`);
  await db.execute(sql`set role northstar_app`);
  expect(updatesWaiting(await readMigrationState(db))).toBe(false);
  await expect(readGitHubProjects(db, candidateId)).rejects.toMatchObject({
    issue: "project_schema",
  });
  await db.execute(sql`reset role`);
  await db.execute(sql.raw(repair));
  await db.execute(sql`set role northstar_app`);
  expect(await readGitHubProjects(db, candidateId)).toEqual([]);
  const synced = await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
  expect(synced).toEqual({ ok: true, saved: true, projectId: project.project.id });
  expect(await readAiProjects(db, candidateId)).toEqual(before);
  const history = await readGitHubProjects(db, candidateId);
  await db.execute(sql`reset role`);
  await db.execute(sql.raw(repair));
  await expect(db.execute(sql`delete from github_project_snapshot`)).rejects.toThrow();
  await expect(db.execute(sql`truncate github_project_snapshot`)).rejects.toThrow();
  await db.execute(sql`set role northstar_app`);
  expect(await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).toEqual({
    ...synced,
    saved: false,
  });
  expect(await readGitHubProjects(db, candidateId)).toEqual(history);
});

it("restores missing project and removal tables for first sync and keeps removal decisions", async () => {
  await db.execute(sql`drop table growth_ai_project, growth_ai_project_removal`);
  await db.execute(sql`set role northstar_app`);
  await expect(saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).rejects.toMatchObject({
    issue: "project_schema",
  });
  await db.execute(sql`reset role`);
  await db.execute(sql.raw(repair));
  await db.execute(sql`set role northstar_app`);
  const first = await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT });
  if (!first.ok) throw new Error("sync failed");
  await removeAiProject(db, { candidateId, projectId: first.projectId });
  await db.execute(sql`reset role`);
  await db.execute(sql.raw(repair));
  await db.execute(sql`set role northstar_app`);
  expect(await saveGitHubProject(db, { candidateId, snapshot: SNAPSHOT })).toEqual({
    ok: false,
    reason: "removed",
  });
});
