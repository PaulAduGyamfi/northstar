import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { type SpendPorts, spendEndpoints, submittedThisMonth } from "./spend.js";
import { portOf, type Sent, send } from "./test/http.js";

// Model spend on Health (NS-219) over a real http server, with the stored spend faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let ports: SpendPorts;
let reads: number;

const ROWS = [
  { route: "mail-classify", todayCalls: 12, todayUsd: 2, monthCalls: 40, monthUsd: 9.5 },
  { route: "job-extract", todayCalls: 3, todayUsd: 0.3, monthCalls: 20, monthUsd: 4 },
];

beforeEach(async () => {
  reads = 0;
  ports = {
    caps: { dailyUsd: 5, monthlyUsd: 100 },
    spent: async () => {
      reads++;
      return { todayUsd: 4.2, monthUsd: 31.5 };
    },
    byRoute: async () => [],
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
      extensionTokenSha256: EXT_HASH,
      // A getter, so a test can swap the ports after the server starts.
      extra: spendEndpoints({
        get caps() {
          return ports.caps;
        },
        get history() {
          return ports.history;
        },
        spent: (now) => ports.spent(now),
        byRoute: (now) => ports.byRoute(now),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: "/system/spend", headers });

describe("GET /system/spend", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get({})).status,
      (await get({ authorization: "Bearer test-extension-token" })).status,
      reads,
    ]).toEqual([401, 401, 0]);
  });

  it("answers today's and this month's spend, the caps and what is paused", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        todayUsd: 4.2,
        monthUsd: 31.5,
        dailyCapUsd: 5,
        monthlyCapUsd: 100,
        paused: [{ priority: "low", cap: "daily" }],
        routes: [],
      },
    ]);
  });

  it("lists each route's calls and spend, its own cap and whether that cap holds it (NS-362)", async () => {
    ports = {
      ...ports,
      caps: {
        dailyUsd: 5,
        monthlyUsd: 100,
        routeDailyUsd: { "mail-classify": 2, "answer-draft": 1 },
      },
      byRoute: async () => ROWS,
    };
    const res = await get();
    expect(JSON.parse(res.body).routes).toEqual([
      { ...ROWS[0], dailyCapUsd: 2, paused: true },
      { ...ROWS[1], dailyCapUsd: null, paused: false },
      {
        route: "answer-draft",
        todayCalls: 0,
        todayUsd: 0,
        monthCalls: 0,
        monthUsd: 0,
        dailyCapUsd: 1,
        paused: false,
      },
    ]);
  });

  it("still answers the totals, with no route list, when only the routes' spend can't be read", async () => {
    ports = {
      ...ports,
      byRoute: async () => {
        throw new Error("database down");
      },
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        todayUsd: 4.2,
        monthUsd: 31.5,
        dailyCapUsd: 5,
        monthlyCapUsd: 100,
        paused: [{ priority: "low", cap: "daily" }],
        routes: null,
      },
    ]);
  });

  it("answers null caps and nothing paused when no cap is set", async () => {
    ports = { ...ports, caps: { dailyUsd: null, monthlyUsd: null } };
    const res = await get();
    expect(JSON.parse(res.body)).toEqual({
      todayUsd: 4.2,
      monthUsd: 31.5,
      dailyCapUsd: null,
      monthlyCapUsd: null,
      paused: [],
      routes: [],
    });
  });

  it("answers 503 when spend can't be read", async () => {
    ports = {
      ...ports,
      spent: async () => {
        throw new Error("database down");
      },
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("monthly submission count", () => {
  it("counts a manual start and a later interview by submission time exactly once", async () => {
    const now = new Date("2026-01-10T00:00:00Z");
    const sent = { to: "submitted", at: new Date("2026-01-01T00:00:00Z") };
    expect(
      submittedThisMonth(
        [
          { moves: [sent] },
          { moves: [sent, sent, { to: "in_process", at: now }] },
          { moves: [{ ...sent, at: new Date("2025-12-31T23:59:59Z") }] },
          { moves: [{ ...sent, at: new Date("2026-01-11T00:00:00Z") }] },
          { moves: [{ to: "queued", at: now }] },
        ],
        now,
      ),
    ).toBe(2);
    expect(submittedThisMonth([], now)).toBe(0);
    expect(
      submittedThisMonth(
        Array.from({ length: 5000 }, () => ({ moves: [sent] })),
        now,
      ),
    ).toBeNull();
  });

  it("returns only the count and keeps spending available if history fails", async () => {
    ports.history = async () => [{ moves: [{ to: "submitted", at: new Date(0) }] }];
    const body = JSON.parse((await get()).body);
    expect(body.monthSubmissions).toBe(0);
    expect(body).not.toHaveProperty("history");
    ports.history = async () => {
      throw new Error("unavailable");
    };
    expect(JSON.parse((await get()).body)).toMatchObject({
      monthSubmissions: null,
      monthUsd: 31.5,
    });
  });
});
