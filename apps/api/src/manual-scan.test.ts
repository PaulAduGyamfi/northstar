import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  type AlertResult,
  createManualScan,
  manualScanEndpoints,
  type Progress,
} from "./manual-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const WEB = "http://northstar.localhost:3100";
let server: Server;
let cookie: string;
let starts: number;
let gmail: PromiseWithResolvers<AlertResult>;
let report: (counts: Progress) => void;
const countListings = vi.fn<() => Promise<number>>();

beforeEach(async () => {
  starts = 0;
  countListings.mockReset().mockResolvedValue(4);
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
            report = progress;
            progress({ checked: 3, total: 7 });
            return gmail.promise;
          },
        ),
        countListings,
      ),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

describe("manual scan API", () => {
  const request = () =>
    send(server, {
      method: "POST",
      path: "/system/manual-scan",
      headers: { cookie, origin: WEB, "content-type": "application/json" },
      body: "{}",
    });
  const status = () =>
    send(server, {
      method: "GET",
      path: "/system/manual-scan",
      headers: { cookie },
    });

  it("requires a session and starts only one scan while it is running", async () => {
    const unauthenticated = await send(server, {
      method: "POST",
      path: "/system/manual-scan",
      body: "{}",
      headers: { origin: WEB, "content-type": "application/json" },
    });
    expect(unauthenticated.status).toBe(401);
    expect(JSON.parse((await status()).body)).toEqual({ state: "idle" });
    expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(409);
    expect(starts).toBe(1);
    expect((await send(server, { method: "GET", path: "/system/manual-scan" })).status).toBe(401);
    expect(countListings).not.toHaveBeenCalled();
    expect(JSON.parse((await status()).body)).toEqual({
      state: "running",
      linkedin: { state: "running", checked: 3, total: 7, listings: 4 },
    });
    const linkedin = { state: "done", checked: 7, total: 7, listings: 12 } as const;
    gmail.resolve(linkedin);
    expect(JSON.parse((await status()).body)).toEqual({ state: "nothing_due", linkedin });
    expect(countListings).toHaveBeenCalledTimes(1);
  });

  it("counts committed listings once per polled progress update and retries a failed count", async () => {
    await request();
    const read = async () => JSON.parse((await status()).body).linkedin;
    const first = { state: "running", checked: 3, total: 7, listings: 4 };
    expect(await Promise.all([read(), read()])).toEqual([first, first]);
    expect(await read()).toEqual(first);
    expect(countListings).toHaveBeenCalledTimes(1);

    report({ checked: 4, total: 7 });
    report({ checked: 5, total: 7 });
    expect(countListings).toHaveBeenCalledTimes(1);
    const next = { state: "running", checked: 5, total: 7 };
    countListings.mockRejectedValueOnce(new Error("private")).mockResolvedValueOnce(9);
    expect(await read()).toEqual(next);
    expect(await read()).toEqual({ ...next, listings: 9 });
  });

  it("discards pending counts when Gmail finishes and never reuses counts in another scan", async () => {
    const pending = Promise.withResolvers<number>();
    countListings.mockReturnValueOnce(pending.promise);
    await request();
    const waiting = status();
    await vi.waitFor(() => expect(countListings).toHaveBeenCalledTimes(1));
    gmail.resolve({ state: "failed" });
    await new Promise<void>((resolve) => setImmediate(resolve));
    pending.resolve(2);
    expect(JSON.parse((await waiting).body)).toEqual({
      state: "nothing_due",
      linkedin: { state: "failed" },
    });
    gmail = Promise.withResolvers<AlertResult>();
    await request();
    expect(JSON.parse((await status()).body).linkedin.listings).toBe(4);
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
