import { createServer, type Server } from "node:http";
import type { Watch, WatchInput } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { type WatchPorts, watchEndpoints } from "./watches.js";

// "Companies to watch" on Settings (NS-298 slice 3) over a real http server, with the database
// faked. Synthetic boards only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const NOW = new Date("2026-11-28T12:00:00Z");
const ID = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const WATCH: Watch = {
  id: ID,
  ats: "greenhouse",
  board: "acme",
  url: "https://boards.greenhouse.io/acme",
  tier: 2,
  status: "ok",
  nextPollAt: NOW,
  lastPolledAt: new Date("2026-11-28T11:55:00Z"),
  lastSuccessAt: new Date("2026-11-28T11:55:30Z"),
  consecutiveFailures: 0,
  consecutiveEmpty: 0,
  lastError: "FetchFailed: secret detail",
  jobsFound: 12,
  origin: "paul",
};

let server: Server;
let cookie: string;
let added: WatchInput[];
let ports: WatchPorts;

beforeEach(async () => {
  added = [];
  ports = {
    list: async () => [WATCH],
    add: async (watch) => {
      added.push(watch);
      return { status: "added", id: ID };
    },
    remove: async (id) => id === ID,
    retry: async (id) => id === ID,
    discoveryOn: async () => true,
    now: () => NOW,
  };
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
      // Through `ports` at call time, so a test can swap a port after the server starts.
      extra: watchEndpoints({
        list: () => ports.list(),
        add: (w) => ports.add(w),
        remove: (id) => ports.remove(id),
        retry: (id) => ports.retry(id),
        discoveryOn: () => ports.discoveryOn(),
        now: () => ports.now(),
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
    path: "/settings/companies",
    headers: withCookie ? { cookie } : {},
  });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("GET /settings/companies (NS-298)", () => {
  it("refuses a request without a session with 401", async () => {
    expect((await get(false)).status).toBe(401);
  });

  it("lists each board with its status, minutes since it was read and jobs found, never its error", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        watches: [
          {
            id: ID,
            kind: "greenhouse",
            board: "acme",
            tier: 2,
            status: "ok",
            lastReadMinutesAgo: 4,
            jobsFound: 12,
            foundByNorthstar: false,
          },
        ],
        foundCount: 0,
        discoveryOn: true,
      },
    ]);
  });

  it("counts the boards Northstar found and says whether finding new ones is on (NS-330)", async () => {
    ports.list = async () => [
      WATCH,
      { ...WATCH, origin: "northstar" },
      { ...WATCH, origin: "northstar" },
    ];
    ports.discoveryOn = async () => false;
    const body = JSON.parse((await get()).body);
    expect([body.foundCount, body.discoveryOn]).toEqual([2, false]);
  });

  it("answers 503 when the discovery switch can't be read", async () => {
    ports.discoveryOn = async () => {
      throw new Error("database down");
    };
    expect((await get()).status).toBe(503);
  });

  it("marks a board Northstar found by itself (NS-317)", async () => {
    ports.list = async () => [{ ...WATCH, origin: "northstar" }];
    expect(JSON.parse((await get()).body).watches[0].foundByNorthstar).toBe(true);
  });

  it("says a board not read yet has no last read", async () => {
    ports.list = async () => [{ ...WATCH, lastSuccessAt: null }];
    expect(JSON.parse((await get()).body).watches[0].lastReadMinutesAgo).toBeNull();
  });

  it("answers 503 when the boards can't be read", async () => {
    ports.list = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /settings/companies/add (NS-298)", () => {
  it("refuses a request without a session with 401, and watches nothing", async () => {
    const res = await post(
      "/settings/companies/add",
      { url: "https://boards.greenhouse.io/acme", tier: 2 },
      false,
    );
    expect([res.status, added]).toEqual([401, []]);
  });

  it("watches a pasted board link at the chosen pace, through the command's own check", async () => {
    const res = await post("/settings/companies/add", {
      url: "  https://jobs.lever.co/globex  ",
      tier: 1,
    });
    expect([res.status, JSON.parse(res.body), added]).toEqual([
      200,
      { status: "added" },
      [{ ats: "lever", board: "globex", url: "https://jobs.lever.co/globex", tier: 1 }],
    ]);
  });

  it("says a board already watched is already watched", async () => {
    ports.add = async () => ({ status: "exists", id: ID });
    const res = await post("/settings/companies/add", {
      url: "https://boards.greenhouse.io/acme",
      tier: 2,
    });
    expect(JSON.parse(res.body)).toEqual({ status: "exists" });
  });

  it("refuses a link that isn't a job board with a fixed code, and watches nothing", async () => {
    const res = await post("/settings/companies/add", {
      url: "https://www.example.com/careers",
      tier: 2,
    });
    expect([res.status, res.body, added]).toEqual([
      400,
      JSON.stringify({ error: "not_a_board" }),
      [],
    ]);
  });

  it("refuses a pace other than 1, 2 or 3", async () => {
    const res = await post("/settings/companies/add", {
      url: "https://boards.greenhouse.io/acme",
      tier: 4,
    });
    expect([res.status, added]).toEqual([400, []]);
  });
});

describe("POST /settings/companies/remove and /retry (NS-298)", () => {
  it("stops watching a board", async () => {
    const res = await post("/settings/companies/remove", { id: ID });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { done: true }]);
  });

  it("puts a board back", async () => {
    const res = await post("/settings/companies/retry", { id: ID });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { done: true }]);
  });

  it("answers 404 for a board that isn't watched", async () => {
    const res = await post("/settings/companies/remove", { id: OTHER });
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("refuses an id that isn't one", async () => {
    const res = await post("/settings/companies/retry", { id: "acme" });
    expect(res.status).toBe(400);
  });

  it("refuses a request without a session with 401", async () => {
    const res = await post("/settings/companies/remove", { id: ID }, false);
    expect(res.status).toBe(401);
  });
});
