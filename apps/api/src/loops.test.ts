import { createServer, type Server } from "node:http";
import type { StoredFeatures } from "@northstar/db";
import { WORKER_LOOPS } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type LoopPass, type LoopsPorts, loopsEndpoints } from "./loops.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// What runs in the background (NS-351 slice 3) over a real http server, with the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let stored: StoredFeatures;
let passes: LoopPass[];
let ports: LoopsPorts;

beforeEach(async () => {
  stored = {};
  passes = [];
  ports = {
    envText: {},
    readFeatures: async () => stored,
    readLastBoardScan: async () => null,
    readPasses: async () => passes,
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
      extra: loopsEndpoints({
        get envText() {
          return ports.envText;
        },
        readFeatures: () => ports.readFeatures(),
        readLastBoardScan: () => ports.readLastBoardScan(),
        readPasses: () => ports.readPasses(),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/system/loops", headers: withCookie ? { cookie } : {} });

type Body = { loops: { key: string; setting: unknown; lastPass: unknown; everyMinutes: number }[] };
const loopsOf = async (): Promise<Body["loops"]> => (JSON.parse((await get()).body) as Body).loops;

describe("GET /system/loops", () => {
  it("refuses a request without a session with 401", async () => {
    expect((await get(false)).status).toBe(401);
  });

  it("lists every loop in the catalog's order, each never run yet before its first pass", async () => {
    const loops = await loopsOf();
    expect([loops.map((l) => l.key), loops.every((l) => l.lastPass === null)]).toEqual([
      [...WORKER_LOOPS],
      true,
    ]);
  });

  it("gives a loop's setting its value in effect: Paul's over the settings file's", async () => {
    ports.envText = { board_poll: "on", job_pipeline: "on" };
    stored = { job_pipeline: "off" };
    const loops = await loopsOf();
    expect(loops.filter((l) => l.setting !== null).map((l) => [l.key, l.setting])).toEqual([
      ["board_poll", { key: "board_poll", on: true }],
      // NS-382: nothing set, so its own default: on.
      ["discovery_seed", { key: "discovery_seed", on: true }],
      ["job_pipeline", { key: "job_pipeline", on: false }],
    ]);
  });

  it("gives each loop its newest pass, in whole minutes, and leaves out a loop it doesn't know", async () => {
    passes = [
      { loop: "board_poll", outcome: "failed", minutesAgo: 12 },
      { loop: "board_poll", outcome: "ran", minutesAgo: 2.7 },
      { loop: "stale_sweep", outcome: "off", minutesAgo: 0 },
      { loop: "retired_loop", outcome: "ran", minutesAgo: 1 },
    ];
    const loops = await loopsOf();
    expect(loops.filter((l) => l.lastPass !== null).map((l) => [l.key, l.lastPass])).toEqual([
      ["board_poll", { outcome: "ran", minutesAgo: 2 }],
      ["stale_sweep", { outcome: "off", minutesAgo: 0 }],
    ]);
  });

  it("answers 503 when the passes can't be read, never a list that claims loops never ran", async () => {
    ports.readPasses = async () => {
      throw new Error("down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("answers 503 when the settings can't be read, never a loop claimed off", async () => {
    ports.readFeatures = async () => {
      throw new Error("down");
    };
    expect((await get()).status).toBe(503);
  });
});
