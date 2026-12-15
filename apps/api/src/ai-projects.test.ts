import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { readAiProjects, removeAiProject, syncAiProject } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchProjectFromLink, parseProjectHtml } from "./ai-project-fetch.js";
import { type AiProjectPorts, aiProjectEndpoints } from "./ai-projects.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const SIGNIN_HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const EXT_TOKEN = "k".repeat(32);
const EXT_SHA = createHash("sha256").update(EXT_TOKEN).digest("hex");
const EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const WEB = "http://northstar.localhost:3100";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";

const SAMPLE = {
  id: PROJECT_ID,
  provider: "claude" as const,
  projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
  title: "RAG Study Visualizer",
  trackKey: "proj-rag-study-visualizer",
  status: "active" as const,
  percent: 50,
  completedItems: 2,
  totalItems: 4,
  notes: null,
  createdAt: new Date("2026-12-13T18:00:00Z"),
  updatedAt: new Date("2026-12-13T18:00:00Z"),
};

describe("parseProjectHtml", () => {
  it("extracts title and checkbox task progress from HTML and ignores Cloudflare challenge titles", () => {
    const html = `
      <html>
        <head><title>RAG Study Visualizer | Claude</title></head>
        <body>
          <input type="checkbox" checked />
          <input type="checkbox" checked />
          <input type="checkbox" />
          <input type="checkbox" />
        </body>
      </html>
    `;
    expect(parseProjectHtml(html)).toEqual({
      title: "RAG Study Visualizer",
      completedItems: 2,
      totalItems: 4,
      percent: 50,
    });

    expect(parseProjectHtml("<html><head><title>Just a moment...</title></head></html>")).toEqual({
      title: null,
      completedItems: null,
      totalItems: null,
      percent: null,
    });
  });
});

describe("aiProjectEndpoints", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((done) => server?.close(() => done()));
      server = undefined;
    }
  });

  it("saves a title-only artifact once, protects removal and allows signed-in recovery", async () => {
    const { db, close } = await createTestDb();
    try {
      const candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
      const sessions = createSessions(() => 0);
      const cookie = `ns_session=${sessions.open().token}`;
      const app = createServer();
      server = app;
      await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
      app.on(
        "request",
        createApi({
          config: { signinKeySha256: SIGNIN_HASH, port: portOf(app), webOrigin: WEB },
          sessions,
          extensionTokenSha256: EXT_SHA,
          extra: aiProjectEndpoints({
            list: () => readAiProjects(db, candidateId),
            sync: (snapshot, options) =>
              syncAiProject(db, { candidateId, snapshot, restoreRemoved: options?.restoreRemoved }),
            remove: (projectId) => removeAiProject(db, { candidateId, projectId }),
          }),
        }),
      );
      const projectUrl = `${SAMPLE.projectUrl}#no_universal_links`;
      const sync = () =>
        send(app, {
          method: "POST",
          path: "/growth/project-sync",
          headers: {
            authorization: `Bearer ${EXT_TOKEN}`,
            origin: EXT_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            projectUrl,
            title: "Example learning artifact",
            completedItems: null,
            totalItems: null,
            percent: null,
          }),
        });
      expect((await sync()).status).toBe(200);
      expect((await sync()).status).toBe(200);
      const saved = await readAiProjects(db, candidateId);
      expect(saved).toHaveLength(1);
      const project = saved[0];
      if (!project) throw new Error("project missing");
      expect(project.projectUrl).toBe(SAMPLE.projectUrl);
      await removeAiProject(db, { candidateId, projectId: project.id });
      expect((await sync()).status).toBe(409);
      const restored = await send(app, {
        method: "POST",
        path: "/growth/projects",
        headers: { cookie, origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ projectUrl: SAMPLE.projectUrl }),
      });
      expect(restored.status).toBe(200);
      expect((await sync()).status).toBe(200);
      expect(await readAiProjects(db, candidateId)).toHaveLength(1);
    } finally {
      await close();
    }
  }, 30000);

  it("adds via link with automatic fetch, refreshes via sync, removes behind session auth, and syncs behind extension auth", async () => {
    const syncMock = vi
      .fn()
      .mockResolvedValue({ ok: true as const, project: SAMPLE, created: true });
    const ports: AiProjectPorts = {
      list: vi.fn().mockResolvedValue([SAMPLE]),
      sync: syncMock,
      remove: vi.fn().mockResolvedValue({ ok: true as const }),
      fetchLink: vi.fn().mockResolvedValue({
        title: "RAG Study Visualizer",
        completedItems: 2,
        totalItems: 4,
        percent: 50,
      }),
    };

    const sessions = createSessions(() => 0);
    const cookie = `ns_session=${sessions.open().token}`;
    server = createServer();
    await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
    const config: ApiConfig = {
      signinKeySha256: SIGNIN_HASH,
      port: portOf(server),
      webOrigin: WEB,
    };
    server.on(
      "request",
      createApi({
        config,
        sessions,
        extensionTokenSha256: EXT_SHA,
        extra: aiProjectEndpoints(ports),
      }),
    );

    const unauth = await send(server, { method: "GET", path: "/growth/projects" });
    expect(unauth.status).toBe(401);

    const added = await send(server, {
      method: "POST",
      path: "/growth/projects",
      headers: { cookie, origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
      }),
    });
    expect(added.status).toBe(200);
    expect(syncMock.mock.calls[0]?.[1]).toEqual({ restoreRemoved: true });
    expect(JSON.parse(added.body)).toMatchObject({
      created: true,
      syncedFromLink: true,
      project: { title: "RAG Study Visualizer", percent: 50, completedItems: 2, totalItems: 4 },
    });

    const refreshed = await send(server, {
      method: "POST",
      path: "/growth/projects/sync",
      headers: { cookie, origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_ID }),
    });
    expect(refreshed.status).toBe(200);
    expect(JSON.parse(refreshed.body)).toMatchObject({ syncedFromLink: true });

    const removed = await send(server, {
      method: "POST",
      path: "/growth/projects/remove",
      headers: { cookie, origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_ID }),
    });
    expect(removed.status).toBe(200);
    expect(JSON.parse(removed.body)).toEqual({ removed: true });

    const synced = await send(server, {
      method: "POST",
      path: "/growth/project-sync",
      headers: {
        authorization: `Bearer ${EXT_TOKEN}`,
        origin: EXT_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
        title: "RAG Study Visualizer",
        completedItems: 2,
        totalItems: 4,
        percent: 50,
      }),
    });
    expect(synced.status).toBe(200);
    expect(syncMock.mock.calls.at(-1)?.[1]).toBeUndefined();
    syncMock.mockResolvedValueOnce({ ok: false, error: { kind: "Removed" } });
    const late = await send(server, {
      method: "POST",
      path: "/growth/project-sync",
      headers: {
        authorization: `Bearer ${EXT_TOKEN}`,
        origin: EXT_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({ projectUrl: SAMPLE.projectUrl, restoreRemoved: true }),
    });
    expect(late.status).toBe(409);
    expect(JSON.parse(late.body).error).toBe("project_removed");
    expect(syncMock.mock.calls.at(-1)?.[1]).toBeUndefined();
    expect(JSON.parse(synced.body)).toMatchObject({
      synced: true,
      title: "RAG Study Visualizer",
      percent: 50,
    });
  });
});

it("does not infer GitHub progress from README checkboxes or language shares", async () => {
  const snapshot = await fetchProjectFromLink("https://github.com/example/project", {
    resolve: async () => ["93.184.216.34"],
    fetch: async () =>
      new Response(
        '<html><title>Project</title><input type="checkbox" checked /> TypeScript 100%</html>',
      ),
  });
  expect(snapshot).toEqual({
    title: "Project",
    percent: null,
    completedItems: null,
    totalItems: null,
  });
});
