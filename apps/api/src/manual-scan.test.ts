import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiConfig } from "./config.js";
import { type AlertResult, createManualScan, manualScanEndpoints } from "./manual-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const WEB = "http://northstar.localhost:3100";
let server: Server;
let cookie: string;
let starts: number;
let gmail: PromiseWithResolvers<AlertResult>;

beforeEach(async () => {
  starts = 0;
  gmail = Promise.withResolvers<AlertResult>();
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
      extra: manualScanEndpoints(
        createManualScan(
          async () => "nothing_due",
          async (progress) => {
            starts++;
            progress({ checked: 3, total: 7 });
            return gmail.promise;
          },
        ),
      ),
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
    const status = () =>
      send(server, {
        method: "GET",
        path: "/system/manual-scan",
        headers: { cookie },
      });
    expect(JSON.parse((await status()).body)).toEqual({
      state: "running",
      linkedin: { state: "running", checked: 3, total: 7 },
    });
    const linkedin = { state: "done", checked: 7, total: 7, listings: 12 } as const;
    gmail.resolve(linkedin);
    expect(JSON.parse((await status()).body)).toEqual({ state: "nothing_due", linkedin });
  });
});

describe("Check now", () => {
  it.each(["busy", "nothing_due", "failed", "done"] as const)(
    "waits for Gmail and reports its results when the board poll returns %s",
    async (board) => {
      const gmail = Promise.withResolvers<AlertResult>();
      const scan = createManualScan(
        async () => board,
        async (progress) => {
          progress({ checked: 20, total: 52 });
          return gmail.promise;
        },
      );
      expect(scan.start()).toBe(true);
      await Promise.resolve();
      expect(scan.state()).toBe("running");
      expect(scan.linkedin()).toEqual({ state: "running", checked: 20, total: 52 });
      expect(scan.start()).toBe(false);
      gmail.resolve({ state: "done", checked: 52, total: 52, listings: 14 });
      await vi.waitFor(() => expect(scan.state()).toBe(board));
      expect(scan.linkedin()).toEqual({ state: "done", checked: 52, total: 52, listings: 14 });
    },
  );

  it("keeps boards running after Gmail fails, drops error detail and clears stale results on retry", async () => {
    const boards = Promise.withResolvers<"done">();
    const scan = createManualScan(
      () => boards.promise,
      async () => {
        throw new Error("private");
      },
    );
    scan.start();
    await vi.waitFor(() => expect(scan.linkedin()).toEqual({ state: "failed" }));
    expect(scan.state()).toBe("running");
    boards.resolve("done");
    await vi.waitFor(() => expect(scan.state()).toBe("done"));
    expect(scan.start()).toBe(true);
    expect(scan.linkedin()).toEqual({ state: "running" });
  });
});
