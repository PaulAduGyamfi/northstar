import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { type TelemetryBody, telemetryEndpoints } from "./telemetry.js";
import { portOf, type Sent, send } from "./test/http.js";

// Run telemetry (NS-546) over a real http server, with packages/funnel faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const NONE = { k: 0, n: 0, enough: false, rate: null, low: null, high: null };
const ATTEMPTS = {
  verifiedSubmit: { ...NONE, dom: 0, mail: 0 },
  silentFailure: {
    ...NONE,
    states: { open: 0, paul_said_sent: 0, not_sent: 0, gave_up: 0, other: 0 },
  },
  formCoverage: NONE,
};
const EMPTY: TelemetryBody = {
  days: 90,
  capped: false,
  attempts: { ...ATTEMPTS, byAts: [{ ats: "greenhouse", metrics: ATTEMPTS }] },
  submitted: {
    autonomous: NONE,
    sentByNorthstar: NONE,
    byAts: [{ ats: "none", metrics: { autonomous: NONE, sentByNorthstar: NONE } }],
  },
};

let server: Server;
let cookie: string;
let read: (days: number | undefined) => Promise<TelemetryBody>;
let asked: (number | undefined)[];

beforeEach(async () => {
  asked = [];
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
      extra: telemetryEndpoints({
        read: (days) => {
          asked.push(days);
          return read(days);
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (query = "", withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: `/pipeline/telemetry${query}`,
    headers: withCookie ? { cookie } : {},
  });

describe("GET /pipeline/telemetry", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await get("", false);
    expect([res.status, asked]).toEqual([401, []]);
  });

  it("answers the rates as numbers and codes, reading the default window", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body), asked]).toEqual([200, EMPTY, [undefined]]);
  });

  it("passes a window of whole days and refuses one outside 7 to 365 without reading", async () => {
    const ok = await get("?days=30");
    const tooShort = await get("?days=3");
    expect([ok.status, tooShort.status, asked]).toEqual([200, 400, [30]]);
  });

  it("answers 503 when the ledger can't be read, never rates of zero", async () => {
    read = async () => {
      throw new Error("down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
