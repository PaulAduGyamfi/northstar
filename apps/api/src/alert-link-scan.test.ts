import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { createLinkScan, type RecoveryContext } from "./alert-link-scan.js";
import { type AlertResult, createManualScan, manualScanEndpoints } from "./manual-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const web = "http://northstar.localhost:3100";
const token: string = randomUUID();
const hash = createHash("sha256").update(token).digest("hex");
const complete = { state: "done", checked: 399, total: 399, listings: 25 } as const;
const server = createServer();
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  server.removeAllListeners("request");
});

async function setup(recover?: (context: RecoveryContext) => Promise<void>) {
  let clock = 1000;
  const now = () => clock;
  const sessions = createSessions(now);
  const session = sessions.open().token;
  const cookie = `ns_session=${session}`;
  const mail = Promise.withResolvers<AlertResult>();
  const scan = createManualScan(
    async () => "nothing_due",
    async (report) => {
      report({ checked: 3, total: 399 });
      return mail.promise;
    },
  );
  const allowed = vi.fn(async () => true);
  const counts = vi.fn(async () => ({ ready: 0, pending: 2 }));
  const links = createLinkScan({ now, live: sessions.isLive, allowed, recover });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.on(
    "request",
    createApi({
      config: { webOrigin: web, signinKeySha256: hash, port: portOf(server) },
      extensionTokenSha256: hash,
      sessions,
      extra: manualScanEndpoints(scan, counts, links),
    }),
  );
  const path = "/system/manual-scan";
  const headers = { "content-type": "application/json" };
  const start = () =>
    send(server, {
      method: "POST",
      path,
      headers: { ...headers, cookie, origin: web },
      body: "{}",
    });
  const status = async () =>
    JSON.parse((await send(server, { method: "GET", path, headers: { cookie } })).body);
  const started = JSON.parse((await start()).body);
  // NS-476: a token alone reaches nothing here, and no lookup is offered to the extension.
  const resolve = () =>
    send(server, {
      method: "POST",
      path: "/jobs/linkedin/resolve",
      headers: { ...headers, authorization: `Bearer ${token}` },
      body: JSON.stringify({ scanId: randomUUID() }),
    });
  return {
    mail,
    started,
    resolve,
    start,
    status,
    allowed,
    counts,
    cancel: (other = false) =>
      send(server, {
        method: "POST",
        path: `${path}/stop-links`,
        headers: {
          ...headers,
          cookie: other ? `ns_session=${sessions.open().token}` : cookie,
          origin: web,
        },
        body: "{}",
      }),
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

it("keeps checking saved postings, publishes results and refreshes unchanged link counts", async () => {
  const wait = Promise.withResolvers<void>();
  let report: RecoveryContext["report"] | undefined;
  const t = await setup(async (ctx) => {
    report = ctx.report;
    await wait.promise;
  });
  t.mail.resolve(complete);
  expect(await t.status()).toMatchObject({
    state: "running",
    links: { state: "done", recovery: { state: "running", checked: 0 } },
  });
  expect((await t.start()).status).toBe(409);
  report?.(true);
  expect((await t.status()).links).toMatchObject({
    enriched: 1,
    recovery: { state: "running", checked: 1, added: 1 },
  });
  expect(t.counts).toHaveBeenCalledTimes(2);
  wait.resolve();
  expect(await t.status()).toMatchObject({
    state: "nothing_due",
    links: { recovery: { state: "done", added: 1 } },
  });
});

it("only the starting session can stop saved posting recovery", async () => {
  const wait = Promise.withResolvers<void>();
  let context: RecoveryContext | undefined;
  const t = await setup(async (ctx) => {
    context = ctx;
    await wait.promise;
  });
  expect((await t.cancel(true)).status).toBe(403);
  expect(context?.signal.aborted).toBe(false);
  expect((await t.cancel()).status).toBe(200);
  expect(context?.signal.aborted).toBe(true);
  expect(await context?.allowed()).toBe(false);
  expect((await t.status()).links).toMatchObject({ recovery: { state: "stopped" } });
  wait.resolve();
  t.mail.resolve(complete);
});

it("starts no LinkedIn lookup: the start answers no scan ID and the lookup route is gone", async () => {
  const t = await setup(async () => {});
  expect(t.started).toEqual({ state: "running" });
  expect((await t.resolve()).status).toBe(404);
  t.mail.resolve(complete);
});
