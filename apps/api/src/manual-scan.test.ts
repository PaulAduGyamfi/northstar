import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { manualScanEndpoints } from "./manual-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const WEB = "http://northstar.localhost:3100";
let server: Server;
let cookie: string;
let starts: number;
let state: "idle" | "running" | "done" | "failed";

beforeEach(async () => {
  starts = 0;
  state = "idle";
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = {
    signinKeySha256: HASH,
    port: portOf(server),
    webOrigin: WEB,
  };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extra: manualScanEndpoints({
        state: () => state,
        start: () => {
          if (state === "running") return false;
          starts++;
          state = "running";
          return true;
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

describe("manual scan API", () => {
  it("requires a session and starts only one scan while it is running", async () => {
    const unauthenticated = await send(server, {
      method: "POST",
      path: "/system/manual-scan",
      body: "{}",
      headers: { origin: WEB, "content-type": "application/json" },
    });
    expect(unauthenticated.status).toBe(401);
    const request = () =>
      send(server, {
        method: "POST",
        path: "/system/manual-scan",
        headers: { cookie, origin: WEB, "content-type": "application/json" },
        body: "{}",
      });
    expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(409);
    expect(starts).toBe(1);
    const status = await send(server, {
      method: "GET",
      path: "/system/manual-scan",
      headers: { cookie },
    });
    expect(JSON.parse(status.body)).toEqual({ state: "running" });
  });
});
