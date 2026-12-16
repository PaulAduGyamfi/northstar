import { createServer, type Server } from "node:http";
import type { CallRecord } from "@northstar/llm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { type StoryHelperPorts, storyHelperEndpoints } from "./story-helper.js";
import { portOf, send } from "./test/http.js";

const WEB = "http://northstar.localhost:3100";
const source = {
  id: "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5a",
  kind: "atom" as const,
  text: "Fixed the routing job.",
};
const notes = {
  sourceId: source.id,
  contribution: "I wrote the patch.",
  outcome: "Calls ran faster.",
};
const prompt = { ...notes, question: "How did you fix it?", limit: 120 };
const facts = { ...notes, role: "ownership", remember: true };
let server: Server;
let cookie: string;
let ports: StoryHelperPorts;
beforeEach(async () => {
  ports = {
    sources: async () => [source],
    suggest: vi.fn(async () => ({
      kind: "drafted" as const,
      draft: {
        sentences: [
          {
            text: "I wrote the patch.",
            cites: [{ id: "personal-notes", quote: notes.contribution }],
          },
        ],
        followUps: [],
      },
      evidence: [source.id],
      record: {} as CallRecord,
    })),
    remember: vi.fn(async () => "saved" as const),
    refreshCareerDna: async () => true,
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.on(
    "request",
    createApi({
      config: { signinKeySha256: "a".repeat(64), port: portOf(server), webOrigin: WEB },
      sessions,
      extensionTokenSha256: "b".repeat(64),
      extra: storyHelperEndpoints(ports),
    }),
  );
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});
const call = (name: string, body?: unknown, signedIn = true) =>
  send(server, {
    method: body ? "POST" : "GET",
    path: `/profile/interview/${name}`,
    headers: { "content-type": "application/json", origin: WEB, ...(signedIn ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
describe("the short interview", () => {
  it("keeps evidence and actions behind the session", async () => {
    expect((await call("sources", undefined, false)).status).toBe(401);
    expect((await call("suggest", prompt, false)).status).toBe(401);
    expect((await call("remember", facts, false)).status).toBe(401);
    expect(JSON.parse((await call("sources")).body)).toEqual({ sources: [source] });
  });
  it("pins only the chosen source and notes without saving a draft", async () => {
    const result = await call("suggest", prompt);
    expect(JSON.parse(result.body)).toEqual({ kind: "draft", text: notes.contribution });
    expect(ports.suggest).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedIds: [source.id, "personal-notes"],
        items: [
          source,
          { kind: "story", id: "personal-notes", text: `${notes.contribution}\n${notes.outcome}` },
        ],
      }),
    );
    expect(ports.remember).not.toHaveBeenCalled();
    ports.sources = async () => [];
    expect((await call("suggest", prompt)).status).toBe(409);
    expect(ports.suggest).toHaveBeenCalledTimes(1);
  });
  it("does not pass an unchecked response or model questions through", async () => {
    ports.suggest = async () => ({
      kind: "needs_human",
      reason: "provenance",
      failures: [],
      record: null,
    });
    expect(JSON.parse((await call("suggest", prompt)).body)).toEqual({ kind: "unavailable" });
    ports.suggest = async () => ({
      kind: "drafted",
      draft: { sentences: [], followUps: ["Model question"] },
      evidence: [],
      record: {} as CallRecord,
    });
    expect(JSON.parse((await call("suggest", prompt)).body)).toEqual({ kind: "follow_up" });
  });
  it("requires approval and accepts no edited prose as reusable evidence", async () => {
    expect((await call("remember", { ...facts, remember: false })).status).toBe(400);
    expect((await call("remember", { ...facts, answer: "New claim" })).status).toBe(400);
    expect(ports.remember).not.toHaveBeenCalled();
    ports.refreshCareerDna = async () => {
      throw Error("unavailable");
    };
    expect((await call("remember", facts)).status).toBe(200);
    expect(ports.remember).toHaveBeenCalledWith(
      expect.objectContaining({
        atomId: source.id,
        contribution: notes.contribution,
        outcome: notes.outcome,
        role: "ownership",
      }),
    );
  });
});
