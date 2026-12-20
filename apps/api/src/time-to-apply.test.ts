import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { type TimeToApplyBody, timeToApplyEndpoints } from "./time-to-apply.js";

// Time to apply (NS-568) over a real http server, with the storage read faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const none = { n: 0, enough: false, p50Hours: null, p90Hours: null };
const BODY: TimeToApplyBody = {
  windowDays: 30,
  minSample: 20,
  skipped: 1,
  stages: [
    { stage: "detect", stat: { n: 20, enough: true, p50Hours: 2, p90Hours: 9.5 } },
    { stage: "prepare", stat: none },
    { stage: "send", stat: none },
    { stage: "total", stat: none },
  ],
  approval: {
    all: { n: 20, enough: true, p50Hours: 12, p90Hours: 30 },
    byApprover: { paul: { n: 20, enough: true, p50Hours: 12, p90Hours: 30 }, rule: none },
    waiting: { count: 2, oldestHours: 40 },
  },
};

let server: Server;
let cookie: string;
let read: () => Promise<TimeToApplyBody>;
let reads: number;

beforeEach(async () => {
  reads = 0;
  read = async () => BODY;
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
      extra: timeToApplyEndpoints({
        read: () => {
          reads += 1;
          return read();
        },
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
    path: "/pipeline/time-to-apply",
    headers: withCookie ? { cookie } : {},
  });

describe("GET /pipeline/time-to-apply", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await get(false);
    expect([res.status, reads]).toEqual([401, 0]);
  });

  it("answers the stages with the approval delay on its own", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, BODY]);
  });

  it("answers 503 when storage can't be read, never a summary of zeros", async () => {
    read = async () => {
      throw new Error("down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("never answers a stage outside its own list", async () => {
    read = async () =>
      ({
        ...BODY,
        stages: [{ stage: "approval", stat: none }],
      }) as unknown as TimeToApplyBody;
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([500, { error: "internal" }]);
  });
});
