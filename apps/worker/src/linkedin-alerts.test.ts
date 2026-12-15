import { alertCoverage, readAlertPage, schema, setKillSwitch } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { GoogleReadToken } from "@northstar/gateways";
import { ALERT_SENDER } from "@northstar/inbox";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GoogleReadsPorts } from "./activities/google-reads.js";
import { scanLinkedInAlerts } from "./manual-alerts.js";
import { googleReadsPorts } from "./wiring.js";

let test: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  test = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await test.close();
});

it("reads alert MIME through guarded Gmail only, once, and honors the feed switch", async () => {
  const { db } = test;
  const [row] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
  const owner = CandidateId.parse(row?.id);
  const reads = {
    client: { clientId: "1-test.apps.googleusercontent.com", clientSecret: "test-secret" },
    vaultKeyFile: "/keys/test.key",
  };
  const ports = googleReadsPorts(
    db,
    { googleReads: reads, draftingLlm: null, featureEnv: {} },
    () => {},
  );
  const mailbox = "test@example.com";
  const queries: string[] = [];
  const bodies: string[] = [];
  const hosts = new Set<string>();
  const id = "12345abc";
  const message = { id, threadId: id };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    hosts.add(url.host);
    if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: mailbox });
    if (url.pathname.endsWith("/messages")) {
      const query = url.searchParams.get("q") ?? "";
      if (query.includes("jobalerts-noreply")) queries.push(query);
      return Response.json({ messages: [message] });
    }
    if (!url.pathname.endsWith(`/${id}`)) return new Response(null, { status: 404 });
    const full = url.searchParams.get("format") === "full";
    if (full) bodies.push(id);
    return Response.json({
      ...message,
      internalDate: String(Date.now() - 60000),
      payload: {
        headers: [
          { name: "From", value: `LinkedIn Job Alerts <${ALERT_SENDER}>` },
          { name: "Delivered-To", value: mailbox },
          { name: "Subject", value: "Job offer engineer" },
          {
            name: "Authentication-Results",
            value:
              'mx.google.com; dkim=pass header.i=@linkedin.com header.s=example header.b="abC1/2+d"; dmarc=pass header.from=linkedin.com',
          },
        ],
        parts: full
          ? [
              {
                mimeType: "text/plain",
                body: {
                  data: Buffer.from(
                    "Backend Engineer\nGlobex\nBoston, MA\n3 connections\nThis company is actively hiring\nView job: https://www.linkedin.com/comm/jobs/view/1234?tracking=private",
                  ).toString("base64url"),
                },
              },
            ]
          : [],
      },
    });
  });
  const run = () => ports.run("inbox", owner, new GoogleReadToken("test-key"));
  await run();
  await run();
  await setKillSwitch(db, {
    candidateId: owner,
    subsystem: "source:feed",
    enabled: false,
    actor: "user",
    reason: "Test",
  });
  await run();
  expect(queries).toHaveLength(2);
  expect(bodies).toEqual([id]);
  expect(hosts).toEqual(new Set(["gmail.googleapis.com"]));
  expect((await alertCoverage(db, owner, new Date())).unique).toBe(1);
  const page = await readAlertPage(db, owner, new Date(), 1);
  expect(page.jobs).toMatchObject([
    { postingId: "1234", company: "Globex", location: "Boston, MA", jobId: null },
  ]);
  expect(JSON.stringify(page)).not.toContain("tracking");
  expect(await db.select().from(schema.job)).toEqual([]);
});

it("checks only LinkedIn mail across every page on demand, then reuses the successful receipts", async () => {
  const { db } = test;
  const [row] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
  const owner = CandidateId.parse(row?.id);
  const access = vi.fn(async () => ({ kind: "ok" as const, token: new GoogleReadToken("fake") }));
  const mailbox = "test@example.com";
  const queries: string[] = [];
  const bodies: string[] = [];
  const progress: unknown[] = [];
  const run = () =>
    scanLinkedInAlerts(db, owner, { ready: () => true, access }, (counts) => progress.push(counts));
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.host).toBe("gmail.googleapis.com");
    if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: mailbox });
    if (url.pathname.endsWith("/messages")) {
      queries.push(url.searchParams.get("q") ?? "");
      const second = url.searchParams.get("pageToken") === "next";
      const id = second ? "2222" : "1111";
      return Response.json({
        messages: [{ id, threadId: id }],
        nextPageToken: second ? undefined : "next",
      });
    }
    const id = url.pathname.split("/").at(-1);
    const full = url.searchParams.get("format") === "full";
    if (full && id) bodies.push(id);
    return Response.json({
      id,
      threadId: id,
      internalDate: String(Date.now() - 60_000),
      payload: {
        headers: [
          { name: "From", value: ALERT_SENDER },
          { name: "Delivered-To", value: mailbox },
          {
            name: "Authentication-Results",
            value: "mx.google.com; dmarc=pass header.from=linkedin.com",
          },
        ],
        mimeType: "text/plain",
        body: full
          ? {
              data: Buffer.from(
                `Engineer\nGlobex\nBoston, MA\nView job: https://www.linkedin.com/jobs/view/${id}`,
              ).toString("base64url"),
            }
          : {},
      },
    });
  });
  const done = { state: "done", checked: 2, total: 2, listings: 2 };
  expect(await run()).toEqual(done);
  expect(progress).toEqual([0, 1, 2].map((checked) => ({ checked, total: 2 })));
  expect(await run()).toEqual(done);
  expect(queries).toEqual(Array(4).fill(`from:${ALERT_SENDER} newer_than:30d -in:spam -in:trash`));
  expect(bodies).toEqual(["1111", "2222"]);
  expect((await readAlertPage(db, owner, new Date(), 1)).jobs).toHaveLength(2);
  expect(await db.select().from(schema.job)).toEqual([]);
});

it("reports disabled reads, missing access and a pause during a scan without fetching a body", async () => {
  const { db } = test;
  const [row] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
  const owner = CandidateId.parse(row?.id);
  const access = vi.fn<GoogleReadsPorts["access"]>();
  const run = (ready = true) =>
    scanLinkedInAlerts(db, owner, { ready: () => ready, access }, () => {});
  const pause = (subsystem: string) =>
    setKillSwitch(db, {
      candidateId: owner,
      subsystem,
      enabled: false,
      actor: "user",
      reason: "Test",
    });
  const get = vi.fn(async () => {
    await pause("source:feed");
    return Response.json({ emailAddress: "test@example.com" });
  });
  vi.stubGlobal("fetch", get);
  expect(await run(false)).toEqual({ state: "setup" });
  access.mockResolvedValueOnce({ kind: "not_connected" });
  expect(await run()).toEqual({ state: "connect" });
  access.mockResolvedValueOnce({ kind: "broken" });
  expect(await run()).toEqual({ state: "reconnect" });
  access.mockResolvedValueOnce({ kind: "held_back" });
  expect(await run()).toEqual({ state: "failed" });
  access.mockResolvedValueOnce({ kind: "paused" });
  expect(await run()).toEqual({ state: "reads_paused" });
  expect(get).not.toHaveBeenCalled();
  access.mockResolvedValueOnce({ kind: "ok", token: new GoogleReadToken("fake") });
  expect(await run()).toEqual({ state: "feeds_paused" });
  expect(await run()).toEqual({ state: "feeds_paused" });
  expect(access).toHaveBeenCalledTimes(5);
  expect(get).toHaveBeenCalledTimes(1);
});
