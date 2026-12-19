import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { GrowthStorageError } from "@northstar/db";
import type { GitHubSnapshot } from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type GitHubProjectPorts, githubProjectEndpoints } from "./github-projects.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const TOKEN = "k".repeat(32),
  ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
  WEB = "http://northstar.localhost:3100";
const ID = "11111111-1111-4111-8111-111111111111";
const snapshot: GitHubSnapshot = {
  repositoryUrl: "https://github.com/example/project",
  username: "coder",
  fork: false,
  stars: 12,
  forks: 3,
  pushedAt: null,
  languages: [{ name: "Python", bytes: 100 }],
  commits: [{ sha: "a".repeat(40), languages: ["TypeScript"] }],
  attribution: "matched",
};
let server: Server;
let cookie: string;
const ports = (): GitHubProjectPorts => ({
  list: vi
    .fn()
    .mockResolvedValue([
      { ...snapshot, projectId: ID, snapshotId: ID, savedAt: "2026-12-15T10:00:00Z" },
    ]),
  read: vi.fn().mockResolvedValue({ ok: true, snapshot, cached: false }),
  save: vi.fn().mockResolvedValue({ ok: true, projectId: ID, saved: true }),
  refresh: vi.fn().mockResolvedValue(true),
});
async function start(p: GitHubProjectPorts) {
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.on(
    "request",
    createApi({
      config: {
        signinKeySha256: createHash("sha256").update("test-key").digest("hex"),
        port: portOf(server),
        webOrigin: WEB,
      },
      sessions,
      extensionTokenSha256: createHash("sha256").update(TOKEN).digest("hex"),
      extra: githubProjectEndpoints(p),
    }),
  );
}
afterEach(async () => {
  if (server) await new Promise<void>((done) => server.close(() => done()));
});
const ext = {
  origin: ORIGIN,
  authorization: `Bearer ${TOKEN}`,
  "content-type": "application/json",
};
const body = () => JSON.stringify({ repositoryUrl: snapshot.repositoryUrl, username: "coder" });
describe("GitHub project endpoints", () => {
  it("keeps profile reads session-only and public sync extension-only without trusting supplied evidence", async () => {
    const p = ports();
    await start(p);
    expect(
      (await send(server, { method: "GET", path: "/growth/github", headers: ext })).status,
    ).toBe(401);
    expect(p.list).not.toHaveBeenCalled();
    expect(
      (await send(server, { method: "GET", path: "/growth/github", headers: { cookie } })).status,
    ).toBe(200);
    expect(
      (
        await send(server, {
          method: "POST",
          path: "/growth/github-sync",
          headers: { cookie, origin: WEB, "content-type": "application/json" },
          body: body(),
        })
      ).status,
    ).toBe(403);
    expect(p.read).not.toHaveBeenCalled();
    const result = await send(server, {
      method: "POST",
      path: "/growth/github-sync",
      headers: ext,
      body: JSON.stringify({ ...JSON.parse(body()), snapshot: { ...snapshot, stars: 99999 } }),
    });
    expect(result.status).toBe(200);
    expect(p.read).toHaveBeenCalledWith(snapshot.repositoryUrl, "coder");
    expect(p.save).toHaveBeenCalledWith(snapshot);
    expect(JSON.parse(result.body)).toMatchObject({
      synced: true,
      attribution: "matched",
      languages: ["TypeScript"],
    });
    expect(p.refresh).toHaveBeenCalledOnce();
  });
  it("can reuse the saved login without sending it back to the extension", async () => {
    const p = ports();
    await start(p);
    const res = await send(server, {
      method: "POST",
      path: "/growth/github-sync",
      headers: ext,
      body: JSON.stringify({ repositoryUrl: snapshot.repositoryUrl }),
    });
    expect(res.status).toBe(200);
    expect(p.read).toHaveBeenCalledWith(snapshot.repositoryUrl, "coder");
    expect(res.body).not.toContain("coder");
  });
  it("rejects invalid hosts and names before reading or saving", async () => {
    const p = ports();
    await start(p);
    for (const input of [
      { repositoryUrl: "https://evil.example/a/b", username: "coder" },
      { repositoryUrl: snapshot.repositoryUrl, username: "../admin" },
    ]) {
      expect(
        (
          await send(server, {
            method: "POST",
            path: "/growth/github-sync",
            headers: ext,
            body: JSON.stringify(input),
          })
        ).status,
      ).toBe(400);
    }
    expect(p.read).not.toHaveBeenCalled();
    expect(p.save).not.toHaveBeenCalled();
  });
  it("does not resurrect removed projects or hide reader failures", async () => {
    const p = ports();
    await start(p);
    vi.mocked(p.read).mockResolvedValueOnce({ ok: false, reason: "rate_limit" });
    expect(
      (
        await send(server, {
          method: "POST",
          path: "/growth/github-sync",
          headers: ext,
          body: body(),
        })
      ).status,
    ).toBe(429);
    expect(p.save).not.toHaveBeenCalled();
    vi.mocked(p.save).mockResolvedValueOnce({ ok: false, reason: "removed" });
    expect(
      (
        await send(server, {
          method: "POST",
          path: "/growth/github-sync",
          headers: ext,
          body: body(),
        })
      ).status,
    ).toBe(409);
    expect(p.refresh).not.toHaveBeenCalled();
  });
  it("keeps durable metadata saved when attribution or DNA refresh is unavailable", async () => {
    const p = ports();
    await start(p);
    vi.mocked(p.read).mockResolvedValue({
      ok: true,
      snapshot: { ...snapshot, attribution: "unavailable", commits: [] },
      cached: false,
    });
    vi.mocked(p.refresh).mockRejectedValue(new Error("offline"));
    const result = await send(server, {
      method: "POST",
      path: "/growth/github-sync",
      headers: ext,
      body: body(),
    });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({
      synced: true,
      attribution: "unavailable",
      commits: 0,
      languages: [],
      careerDnaLater: true,
    });
    expect(result.body).not.toContain("offline");
    expect(p.save).toHaveBeenCalledOnce();
    vi.mocked(p.refresh).mockResolvedValue(false);
    const later = await send(server, {
      method: "POST",
      path: "/growth/github-sync",
      headers: ext,
      body: body(),
    });
    expect(JSON.parse(later.body)).toMatchObject({ synced: true, careerDnaLater: true });
  });
});

it.each([
  ["list", "project_history"],
  ["read", "github_read"],
  ["save", "project_save"],
] as const)("identifies a %s failure without exposing exception text", async (method, code) => {
  const p = ports();
  await start(p);
  vi.mocked(p[method]).mockRejectedValueOnce(new Error("private detail"));
  const result = await send(server, {
    method: "POST",
    path: "/growth/github-sync",
    headers: ext,
    body: JSON.stringify({ repositoryUrl: snapshot.repositoryUrl }),
  });
  expect([result.status, JSON.parse(result.body)]).toEqual([503, { error: code }]);
  expect(p.refresh).not.toHaveBeenCalled();
});

it("retries a rolled-back save once using the same snapshot without reading GitHub again", async () => {
  const p = ports();
  await start(p);
  vi.mocked(p.save).mockRejectedValueOnce(
    new GrowthStorageError("save", { cause: { code: "40P01" } }),
  );
  const result = await send(server, {
    method: "POST",
    path: "/growth/github-sync",
    headers: ext,
    body: body(),
  });
  expect(result.status).toBe(200);
  expect(p.read).toHaveBeenCalledOnce();
  expect(vi.mocked(p.save).mock.calls).toEqual([[snapshot], [snapshot]]);
  expect(p.refresh).toHaveBeenCalledOnce();
});

it.each([
  ["42P01", "project_schema", 1],
  ["42703", "project_column", 1],
  ["42883", "project_function", 1],
  ["42501", "project_access", 1],
  ["53100", "project_disk", 1],
  ["23505", "project_constraint", 1],
  ["40001", "project_busy", 2],
  ["55P03", "project_busy", 2],
  ["unknown", "project_save", 1],
] as const)(
  "maps %s to a safe storage message and bounds retries",
  async (code, issue, attempts) => {
    const p = ports();
    await start(p);
    const error = new GrowthStorageError("save", {
      cause: { code, detail: "sensitive project name" },
    });
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain("sensitive");
    vi.mocked(p.save).mockRejectedValue(error);
    const res = await send(server, {
      method: "POST",
      path: "/growth/github-sync",
      headers: ext,
      body: body(),
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: issue }]);
    expect(p.save).toHaveBeenCalledTimes(attempts);
    expect(p.refresh).not.toHaveBeenCalled();
  },
);

it("returns a project count to the extension and reserves the skill list for the owner's session", async () => {
  const p = ports();
  const scanned = {
    ...snapshot,
    repositorySkills: [{ name: "React", sources: ["topics" as const] }],
  };
  p.read = async () => ({ ok: true, snapshot: scanned, cached: false });
  p.list = async () => [
    { ...scanned, projectId: ID, snapshotId: ID, savedAt: "2026-12-15T10:00:00Z" },
  ];
  await start(p);
  const result = await send(server, {
    method: "POST",
    path: "/growth/github-sync",
    headers: ext,
    body: body(),
  });
  expect(JSON.parse(result.body)).toMatchObject({
    repositorySkillCount: 1,
    languages: ["TypeScript"],
  });
  expect(result.body).not.toContain("React");
  const view = await send(server, { method: "GET", path: "/growth/github", headers: { cookie } });
  expect(JSON.parse(view.body).projects[0].repositorySkills).toEqual(scanned.repositorySkills);
});
