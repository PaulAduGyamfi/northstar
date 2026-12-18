import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type DiagnosticsBody, diagnosticsEndpoints } from "./diagnostics.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Search diagnostics (NS-509) over a real http server, with packages/funnel faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const STEP_KEYS = [
  "applied>responded",
  "responded>screen",
  "screen>technical",
  "technical>onsite",
  "onsite>offer",
] as const;
const EMPTY: DiagnosticsBody = {
  total: 0,
  tooNew: 0,
  tooNewDays: 14,
  minSample: 20,
  stages: { applied: 0, responded: 0, screen: 0, technical: 0, onsite: 0, offer: 0 },
  steps: STEP_KEYS.map((key) => ({
    key,
    n: 0,
    k: 0,
    rate: null,
    low: null,
    high: null,
    baseline: 0.1,
    status: "insufficient" as const,
  })),
  leakiest: null,
  latency: { lt24h: 0, d1to7: 0, gt7d: 0, never: 0 },
  fastShare: null,
  knockout: false,
  channels: [{ channel: "cold", applications: 0, responded: 0 }],
  hypotheses: [{ id: "H1", status: "untested", basis: { kind: "needs", data: "posting_dates" } }],
  diagnosis: { kind: "none" },
};

let server: Server;
let cookie: string;
let read: () => Promise<DiagnosticsBody>;
let reads: number;

beforeEach(async () => {
  reads = 0;
  read = async () => EMPTY;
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
      extra: diagnosticsEndpoints({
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
    path: "/pipeline/diagnostics",
    headers: withCookie ? { cookie } : {},
  });

describe("GET /pipeline/diagnostics", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await get(false);
    expect([res.status, reads]).toEqual([401, 0]);
  });

  it("answers the diagnostics as codes and counts", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, EMPTY]);
  });

  it("answers 503 when the stored funnel can't be read, never a funnel of zeros", async () => {
    read = async () => {
      throw new Error("down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("never answers a rate outside 0 to 1", async () => {
    read = async () => ({ ...EMPTY, fastShare: 1.5 });
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([500, { error: "internal" }]);
  });
});
