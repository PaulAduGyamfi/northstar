import { createServer, type Server } from "node:http";
import type { WaitingToSend } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { waitingToSendEndpoints } from "./waiting-to-send.js";

// "Approved, waiting to send" (NS-384 slice 2) over a real http server, the read faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
// The real SHA-256 of "test-extension-token": a 401 below proves the session route ignores it.
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let read: () => Promise<WaitingToSend>;
let reads: number;

beforeEach(async () => {
  reads = 0;
  read = async () => ({ count: 2, why: "sending_off" });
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
      extra: waitingToSendEndpoints({
        read: () => {
          reads++;
          return read();
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: "/system/waiting-to-send", headers });

describe("GET /system/waiting-to-send (NS-384 slice 2)", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get({})).status,
      (await get({ authorization: "Bearer test-extension-token" })).status,
      reads,
    ]).toEqual([401, 401, 0]);
  });

  it("answers the count and why", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { count: 2, why: "sending_off" }]);
  });

  it("drops anything else the read hands back, such as an id", async () => {
    read = async () =>
      ({ count: 1, why: "paused", applicationId: "a-1" }) as unknown as WaitingToSend;
    expect(JSON.parse((await get()).body)).toEqual({ count: 1, why: "paused" });
  });

  it("answers 503 without the database's message when the read fails", async () => {
    read = async () => {
      throw new Error("connection refused (secret detail)");
    };
    const res = await get();
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});
