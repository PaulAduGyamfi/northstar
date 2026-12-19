import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { type LatencyBody, latencyEndpoints } from "./submission-latency.js";
import { portOf, type Sent, send } from "./test/http.js";

// How long sending takes (NS-547) over a real http server, with the ledger read faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const none = { n: 0, enough: false, p50Seconds: null, p90Seconds: null };
const BODY: LatencyBody = {
  windowDays: 30,
  minSample: 20,
  skipped: 0,
  tiers: [
    { tier: "api", noPath: true, outcomes: { submitted: none, stopped: none } },
    {
      tier: "compiled",
      noPath: false,
      outcomes: {
        submitted: { n: 20, enough: true, p50Seconds: 95, p90Seconds: 140 },
        stopped: { n: 2, enough: false, p50Seconds: null, p90Seconds: null },
      },
    },
    { tier: "fallback", noPath: false, outcomes: { submitted: none, stopped: none } },
  ],
  sites: [
    {
      ats: "greenhouse",
      tier: "compiled",
      outcomes: {
        submitted: { n: 20, enough: true, p50Seconds: 95, p90Seconds: 140 },
        stopped: { n: 2, enough: false, p50Seconds: null, p90Seconds: null },
      },
    },
  ],
};

let server: Server;
let cookie: string;
let read: () => Promise<LatencyBody>;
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
      extra: latencyEndpoints({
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
  send(server, { method: "GET", path: "/pipeline/latency", headers: withCookie ? { cookie } : {} });

describe("GET /pipeline/latency", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await get(false);
    expect([res.status, reads]).toEqual([401, 0]);
  });

  it("answers the summary as codes, counts and seconds", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, BODY]);
  });

  it("answers 503 when the ledger can't be read, never a summary of zeros", async () => {
    read = async () => {
      throw new Error("down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("never answers a site code outside the ledger's own list", async () => {
    read = async () =>
      ({ ...BODY, sites: [{ ...BODY.sites[0], ats: "example.com" }] }) as unknown as LatencyBody;
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([500, { error: "internal" }]);
  });
});
