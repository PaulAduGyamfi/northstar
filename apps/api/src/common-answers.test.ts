import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commonAnswerEndpoints } from "./common-answers.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const WEB = "http://northstar.localhost:3100";
const id = "1".repeat(64);
const item = {
  id,
  question: "Current location",
  scope: "Your current location",
  hint: "Use one line.",
  maxLength: null,
  jobs: [
    {
      applicationId: "00000000-0000-4000-8000-0000000000a1",
      company: "Example",
      jobTitle: "Engineer",
    },
  ],
};
const consent = { id, text: "Example City", remember: true };
let server: Server;
let cookie: string;
let calls: string[];
let pause: (() => Promise<void>) | undefined;

beforeEach(async () => {
  calls = [];
  pause = undefined;
  const sessions = createSessions(() => 0);
  server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.on(
    "request",
    createApi({
      config: { signinKeySha256: "test-only-signin-key", port: portOf(server), webOrigin: WEB },
      sessions,
      extra: commonAnswerEndpoints({
        list: async () => [item],
        save: async (key, text) => {
          calls.push(text);
          if (text === consent.text) await pause?.();
          if (key !== id) return "changed";
          if (text === "invalid") return "invalid";
          if (text === "unavailable") throw new Error("private database detail");
          return { saved: true, matched: 1, started: 0, stillWaiting: 1 };
        },
      }),
    }),
  );
  cookie = `ns_session=${sessions.open().token}`;
});
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const call = (body?: unknown, auth = true) =>
  send(server, {
    method: body ? "POST" : "GET",
    path: body ? "/applications/common-answer" : "/applications/common-questions",
    headers: {
      ...(body ? { origin: WEB, "content-type": "application/json" } : {}),
      ...(auth ? { cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

describe("common answer consent", () => {
  it("requires a session for reads and explicit confirmation of a server-selected group for writes", async () => {
    expect((await call(undefined, false)).status).toBe(401);
    expect((await call(consent, false)).status).toBe(401);
    for (const body of [
      { id, text: "Example City" },
      { ...consent, remember: false },
      { ...consent, jobs: item.jobs },
      { ...consent, text: "   " },
    ]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
  it("returns the scope and reports outstanding questions even when immediate pickup fails", async () => {
    expect(JSON.parse((await call()).body)).toEqual({ items: [item] });
    const reply = await call(consent);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({
      saved: true,
      matched: 1,
      started: 0,
      stillWaiting: 1,
    });
    expect(calls).toEqual([consent.text]);
  });
  it("rejects a simultaneous overwrite of the same reviewed snapshot", async () => {
    let begin = () => {},
      finish = () => {};
    const started = new Promise<void>((done) => {
      begin = done;
    });
    const release = new Promise<void>((done) => {
      finish = done;
    });
    pause = async () => {
      begin();
      await release;
    };
    const first = call(consent);
    await started;
    try {
      expect((await call({ ...consent, text: "A different city" })).status).toBe(409);
    } finally {
      finish();
    }
    expect((await first).status).toBe(200);
    expect(calls).toEqual([consent.text]);
  });
  it("distinguishes stale snapshots, invalid input and unavailable reads without leaking details", async () => {
    expect((await call({ ...consent, id: "2".repeat(64) })).status).toBe(409);
    expect((await call({ ...consent, text: "invalid" })).status).toBe(400);
    const unavailable = await call({ ...consent, text: "unavailable" });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).not.toContain("private database detail");
  });
});
