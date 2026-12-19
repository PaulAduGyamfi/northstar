import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { selfSearchDue, selfSearchEndpoints } from "./self-search.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Search yourself" (NS-561) over a real http server, with the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const NOW = new Date("2026-12-19T12:00:00Z");

let server: Server;
let cookie: string;
let last: Date | null;
let records: number;
let fail: boolean;

beforeEach(async () => {
  last = null;
  records = 0;
  fail = false;
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extra: selfSearchEndpoints({
        last: async () => {
          if (fail) throw new Error("database down");
          return last;
        },
        record: async () => {
          if (fail) throw new Error("database down");
          records += 1;
          last = NOW;
        },
        now: () => NOW,
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/profile/self-search",
    headers: withCookie ? { cookie } : {},
  });
const post = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/profile/self-search",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: "{}",
  });

describe("who may call them", () => {
  it("refuses a request without a session with 401, and records nothing", async () => {
    expect([(await get(false)).status, (await post(false)).status, records]).toEqual([401, 401, 0]);
  });
});

describe("GET /profile/self-search", () => {
  it("says it is time before the first check", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { lastCheckedAt: null, due: true }]);
  });

  it("gives the last check and says it isn't time again within 30 days", async () => {
    last = new Date("2026-12-01T12:00:00Z");
    expect(JSON.parse((await get()).body)).toEqual({
      lastCheckedAt: "2026-12-01T12:00:00.000Z",
      due: false,
    });
  });

  it("says it is time again once the last check is over 30 days old", async () => {
    last = new Date("2026-11-18T12:00:00Z");
    expect(JSON.parse((await get()).body)).toEqual({
      lastCheckedAt: "2026-11-18T12:00:00.000Z",
      due: true,
    });
  });

  it("answers 503 when it can't be read", async () => {
    fail = true;
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /profile/self-search", () => {
  it("records one check per press", async () => {
    const res = await post();
    expect([res.status, JSON.parse(res.body), records]).toEqual([200, { recorded: true }, 1]);
  });

  it("answers 503 when it can't record", async () => {
    fail = true;
    expect((await post()).status).toBe(503);
  });
});

describe("selfSearchDue", () => {
  it("is due only once the last check is over 30 days old", () => {
    const day = 24 * 60 * 60 * 1000;
    expect([
      selfSearchDue(new Date(NOW.getTime() - 30 * day), NOW),
      selfSearchDue(new Date(NOW.getTime() - 30 * day - 1), NOW),
    ]).toEqual([false, true]);
  });
});
