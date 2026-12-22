import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CheckTimeBody, checkTimeEndpoints } from "./check-time.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// How long a person's check takes (NS-602 slice 2) over a real http server, the read faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const BODY: CheckTimeBody = {
  windowDays: 30,
  minSample: 20,
  closed: { n: 24, enough: true, p50Minutes: 4, p90Minutes: 19 },
  sent: { n: 3, enough: false, p50Minutes: null, p90Minutes: null },
  open: 1,
};

let server: Server;
let cookie: string;
let read: () => Promise<CheckTimeBody>;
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
      extra: checkTimeEndpoints({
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
    path: "/pipeline/check-time",
    headers: withCookie ? { cookie } : {},
  });

describe("GET /pipeline/check-time", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await get(false);
    expect([res.status, reads]).toEqual([401, 0]);
  });

  it("answers the closed and sent times and the open count", async () => {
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

  it("never answers a time that isn't whole minutes", async () => {
    read = async () =>
      ({
        ...BODY,
        closed: { n: 24, enough: true, p50Minutes: 4.5, p90Minutes: 19 },
      }) as CheckTimeBody;
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([500, { error: "internal" }]);
  });
});
