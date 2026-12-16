import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { createLinkScan, type RecoveryContext } from "./alert-link-scan.js";
import type { PostingDetails } from "./linkedin-posting.js";
import { type AlertResult, createManualScan, manualScanEndpoints } from "./manual-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const web = "http://northstar.localhost:3100";
const origin = `chrome-extension://${"a".repeat(32)}`;
const token: string = randomUUID();
const hash = createHash("sha256").update(token).digest("hex");
const complete = { state: "done", checked: 399, total: 399, listings: 25 } as const;
const server = createServer();
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  server.removeAllListeners("request");
});

async function setup(configured = true, recover?: (context: RecoveryContext) => Promise<void>) {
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
  const next = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
  const allowed = vi.fn(async () => true);
  const known = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
  const record = vi.fn(
    async (_id: string, url: string | null, _now: Date, details?: PostingDetails) => ({
      linked: url !== null,
      saved: details ? { jobId: "local-id" } : null,
    }),
  );
  const counts = vi.fn(async () => ({ ready: 0, pending: 2 }));
  const links = createLinkScan(
    { now, configured, live: sessions.isLive, allowed, next, record, known, recover },
    () => scan.linkedin()?.state === "running",
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.on(
    "request",
    createApi({
      config: { webOrigin: web, signinKeySha256: hash, port: portOf(server) },
      extensionTokenSha256: configured ? hash : null,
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
  const { scanId } = JSON.parse((await start()).body);
  const post = (args: object = {}, key = token) =>
    send(server, {
      method: "POST",
      path: "/jobs/linkedin/resolve",
      headers: { ...headers, cookie, origin, authorization: `Bearer ${key}` },
      body: JSON.stringify({ scanId, ...args }),
    });
  const step = async (args: object = {}) => JSON.parse((await post(args)).body);
  return {
    mail,
    scanId,
    start,
    status,
    post,
    step,
    next,
    allowed,
    record,
    counts,
    close: () => sessions.close(session),
    known,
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

it("checks prior postings during mail, waits for new mail and finishes after the last employer lookup", async () => {
  const t = await setup();
  t.next.mockResolvedValueOnce("17");
  expect(await t.step()).toEqual({ state: "next", postingId: "17" });
  const url =
    "https://www.linkedin.com/safety/go/?url=https%3A%2F%2Fibmglobal%2Eavature%2Enet%2Fen_US%2Fcareers%2FJobDetail%3FjobId%3D132726%26source%3DSN_LinkedIn&amp;mt=test";
  expect(await t.step({ result: { postingId: "17", url } })).toEqual({ state: "wait" });
  expect(t.record).toHaveBeenCalledWith(
    "17",
    "https://ibmglobal.avature.net/en_US/careers/JobDetail?jobId=132726&source=SN_LinkedIn",
    new Date(1000),
    undefined,
  );
  t.counts.mockResolvedValue({ ready: 1, pending: 1 });
  expect(await t.status()).toMatchObject({
    state: "running",
    linkedin: { listings: 1, checked: 3 },
    links: { found: 1, ready: 1, pending: 1 },
  });
  t.mail.resolve(complete);
  t.next.mockResolvedValueOnce("21");
  expect(await t.step()).toEqual({ state: "next", postingId: "21" });
  expect((await t.start()).status).toBe(409);
  const pending = Promise.withResolvers<{ ready: number; pending: number }>();
  t.counts.mockReturnValueOnce(pending.promise);
  const read = t.status();
  await vi.waitFor(() => expect(t.counts).toHaveBeenCalledTimes(2));
  expect(await t.step({ result: { postingId: "21", url: null } })).toEqual({ state: "done" });
  pending.resolve({ ready: 0, pending: 2 });
  expect(await read).toMatchObject({
    state: "nothing_due",
    links: { state: "done", ready: 1, checked: 2, found: 1 },
  });
  expect(await t.step()).toEqual({ state: "done" });
  expect(t.record).toHaveBeenCalledTimes(2);
});

it("requires both credentials, permits one outstanding posting and binds each result to it", async () => {
  const t = await setup();
  expect(t.scanId).toBeTruthy();
  expect(await t.status()).not.toHaveProperty("scanId");
  expect((await t.post({}, "")).status).toBe(401);
  expect(await t.step({ scanId: randomUUID() })).toEqual({ state: "done" });
  expect(t.next).not.toHaveBeenCalled();
  const work = Promise.withResolvers<string | null>();
  t.next.mockReturnValueOnce(work.promise);
  const first = t.step();
  await vi.waitFor(() => expect(t.next).toHaveBeenCalledOnce());
  expect((await t.post()).status).toBe(409);
  work.resolve("17");
  expect(await first).toMatchObject({ postingId: "17" });
  expect((await t.post()).status).toBe(409);
  expect((await t.post({ result: { postingId: "18", url: null } })).status).toBe(409);
  expect(
    (await t.post({ result: { postingId: "17", url: "https://www.linkedin.com/jobs/view/17/" } }))
      .status,
  ).toBe(400);
  expect(t.record).not.toHaveBeenCalled();
  expect(await t.step({ stop: true })).toEqual({ state: "done" });
  expect(t.record).toHaveBeenCalledWith("17", null, new Date(1000));
  expect((await t.status()).links.state).toBe("stopped");
});

it.each(["signout", "expired", "paused"] as const)(
  "drops a late result after %s",
  async (reason) => {
    const t = await setup();
    t.next.mockResolvedValueOnce("17");
    await t.step();
    if (reason === "signout") t.close();
    if (reason === "expired") t.advance(46000);
    if (reason === "paused") t.allowed.mockResolvedValue(false);
    expect(
      await t.step({ result: { postingId: "17", url: "https://jobs.example.com/17" } }),
    ).toEqual({ state: "done" });
    expect(t.record).not.toHaveBeenCalled();
    expect(t.next).toHaveBeenCalledOnce();
  },
);

it.each([true, false])(
  "ends cleanly without a connected extension (configured %s)",
  async (configured) => {
    const t = await setup(configured);
    expect(Boolean(t.scanId)).toBe(configured);
    t.mail.resolve(complete);
    t.advance(10001);
    expect(await t.status()).toMatchObject({
      state: "nothing_due",
      links: { state: "unavailable", pending: 2, ready: 0 },
    });
    expect(t.next).not.toHaveBeenCalled();
  },
);

it("accepts scoped details only with the issued ID and employer URL, then reports a count without posting text", async () => {
  const t = await setup();
  t.next.mockResolvedValueOnce("17");
  await t.step();
  const url = "https://jobs.example.com/jobs/17";
  const details = { description: "界".repeat(16000), title: "Engineer" };
  const result = { postingId: "17", url, details };
  expect((await t.post({ result: { ...result, url: null } })).status).toBe(400);
  expect(
    (await t.post({ result: { ...result, details: { ...details, html: "raw" } } })).status,
  ).toBe(400);
  expect((await t.post({ result: { ...result, details: { description: " " } } })).status).toBe(400);
  expect((await t.post({ result: { ...result, postingId: "18" } })).status).toBe(409);
  expect(t.record).not.toHaveBeenCalled();
  expect(await t.step({ result })).toEqual({ state: "wait" });
  expect(t.record).toHaveBeenCalledWith("17", url, new Date(1000), details);
  const status = await t.status();
  expect(status.links).toMatchObject({ enriched: 1, checked: 1 });
  expect(JSON.stringify(status)).not.toContain("界");
});

it("keeps the saved company link on the server when Chrome can only read the job description", async () => {
  const t = await setup();
  t.next.mockResolvedValueOnce("42");
  const url = "https://jobs.example.com/jobs/42";
  t.known.mockResolvedValue(url);
  expect(await t.step()).toEqual({ state: "next", postingId: "42", hasCompanyLink: true });
  const details = { description: "Build TypeScript services." };
  expect(await t.step({ result: { postingId: "42", url: null, details } })).toEqual({
    state: "wait",
  });
  expect(t.record).toHaveBeenCalledWith("42", url, new Date(1000), details);
  expect((await t.status()).links.enriched).toBe(1);
  t.mail.resolve(complete);
});

it("never applies the response to a changed destination", async () => {
  const t = await setup();
  t.next.mockResolvedValueOnce("42");
  t.known
    .mockResolvedValueOnce("https://jobs.example.com/jobs/42")
    .mockResolvedValueOnce("https://jobs.example.com/jobs/43");
  expect(await t.step()).toMatchObject({ hasCompanyLink: true });
  await t.step({ result: { postingId: "42", url: null, details: { description: "Stale." } } });
  expect(t.record).toHaveBeenCalledWith("42", null, new Date(1000), undefined);
  expect((await t.status()).links.enriched).toBeUndefined();
  t.mail.resolve(complete);
});

it("keeps scanning saved links when Chrome is unavailable, publishes results and refreshes unchanged link counts", async () => {
  const wait = Promise.withResolvers<void>();
  let report: RecoveryContext["report"] | undefined;
  const t = await setup(false, async (ctx) => {
    report = ctx.report;
    await wait.promise;
  });
  t.mail.resolve(complete);
  expect(await t.status()).toMatchObject({
    state: "running",
    links: { state: "unavailable", recovery: { state: "running", checked: 0 } },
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

it("only the starting session can cancel saved posting recovery and Chrome together", async () => {
  const wait = Promise.withResolvers<void>();
  let context: RecoveryContext | undefined;
  const t = await setup(true, async (ctx) => {
    context = ctx;
    await wait.promise;
  });
  t.next.mockResolvedValueOnce("9");
  await t.step();
  expect((await t.cancel(true)).status).toBe(403);
  expect(context?.signal.aborted).toBe(false);
  expect((await t.cancel()).status).toBe(200);
  expect(context?.signal.aborted).toBe(true);
  expect(await context?.allowed()).toBe(false);
  expect((await t.status()).links).toMatchObject({
    state: "stopped",
    recovery: { state: "stopped" },
  });
  expect(
    await t.step({ result: { postingId: "9", url: "https://jobs.example.com/jobs/9" } }),
  ).toEqual({ state: "done" });
  expect(t.record).not.toHaveBeenCalled();
  wait.resolve();
  t.mail.resolve(complete);
});
