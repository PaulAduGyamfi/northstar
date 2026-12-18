import { createServer, type Server } from "node:http";
import type { BackfillCounts, BackfillEstimate, BackfillOptions } from "@northstar/funnel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BackfillPorts,
  type BackfillRunner,
  backfillEndpoints,
  createBackfillRunner,
  type Readiness,
  type Stop,
} from "./backfill.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Read your past job emails" (NS-510) over a real http server, with the grant, Gmail and the
// model faked: a fake run asks for the go-ahead with a fixed estimate, then fills the counts.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const ESTIMATE: BackfillEstimate = {
  jobEmails: 12,
  byRules: 10,
  forModel: 2,
  deferred: 0,
  estimatedUsd: 0.04,
};

type Fake = {
  ready: Readiness;
  access: "ok" | "paused" | "access";
  throws: Error | null;
  // Set once the run asked for the go-ahead, so a test can wait for it without sleeping.
  asked: Promise<void>;
  // What the run did after the go-ahead: true when it went on to classify.
  classified: boolean;
  records: { finished: boolean; stop: Stop | null }[];
  options: BackfillOptions | null;
};

let server: Server;
let cookie: string;
let fake: Fake;
let runner: BackfillRunner;

function makeFake(): Fake {
  return {
    ready: "ok",
    access: "ok",
    throws: null,
    asked: Promise.resolve(),
    classified: false,
    records: [],
    options: null,
  };
}

function makeRunner(timeoutMs?: number): BackfillRunner {
  let markAsked: () => void = () => {};
  fake.asked = new Promise<void>((done) => {
    markAsked = done;
  });
  const ports: BackfillPorts = {
    ready: async () => fake.ready,
    run: async (options: BackfillOptions, counts: BackfillCounts) => {
      fake.options = options;
      if (fake.access !== "ok") return fake.access;
      counts.listed = 40;
      counts.notJob = 28;
      const askedFor = options.approve?.(ESTIMATE);
      markAsked();
      const go = await askedFor;
      if (fake.throws) throw fake.throws;
      if (go) {
        fake.classified = true;
        counts.ruleClassified = 10;
        counts.modelClassified = 2;
        counts.modelCalls = 2;
        counts.costUsd = 0.03;
      }
      return "ran";
    },
    record: async (finished, _counts, stop) => {
      fake.records.push({ finished, stop });
    },
    stopOf: (error) => (error instanceof Error && error.name === "HeldBack" ? "paused" : "failed"),
    now: () => new Date("2026-12-18T12:00:00Z"),
  };
  return createBackfillRunner(
    ports,
    timeoutMs === undefined ? {} : { decisionTimeoutMs: timeoutMs },
  );
}

beforeEach(async () => {
  fake = makeFake();
  runner = makeRunner();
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
      extra: backfillEndpoints({
        check: () => runner.check(),
        decide: (go) => runner.decide(go),
        view: () => runner.view(),
        settled: () => runner.settled(),
      }),
    }),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (path: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: "{}",
  });

const get = (): Promise<Sent> =>
  send(server, { method: "GET", path: "/pipeline/backfill", headers: { cookie } });

describe("who may call it (NS-510)", () => {
  it("refuses every route without a session with 401, and starts nothing", async () => {
    const statuses = [
      (await post("/pipeline/backfill/check", false)).status,
      (await post("/pipeline/backfill/start", false)).status,
      (await post("/pipeline/backfill/cancel", false)).status,
    ];
    expect([statuses, fake.options]).toEqual([[401, 401, 401], null]);
  });
});

describe("checking and starting the backfill (NS-510)", () => {
  it("refuses to check while Gmail isn't connected, and reads nothing", async () => {
    fake.ready = "not_connected";
    const res = await post("/pipeline/backfill/check");
    expect([res.status, JSON.parse(res.body), fake.options]).toEqual([
      409,
      { error: "not_connected" },
      null,
    ]);
  });

  it("reads nine months back and stops at the estimate until Paul starts it", async () => {
    await post("/pipeline/backfill/check");
    await fake.asked;
    const view = JSON.parse((await get()).body);
    expect([
      view.phase,
      view.estimate,
      fake.classified,
      fake.options?.since,
      fake.options?.maxMessages,
    ]).toEqual(["waiting", ESTIMATE, false, "2026-03-23", 500]);
  });

  it("classifies only after Start, then records one finished run with counts", async () => {
    await post("/pipeline/backfill/check");
    await fake.asked;
    const started = await post("/pipeline/backfill/start");
    await runner.settled();
    const view = JSON.parse((await get()).body);
    expect([
      started.status,
      view.phase,
      view.counts.modelCalls,
      fake.classified,
      fake.records,
    ]).toEqual([200, "finished", 2, true, [{ finished: true, stop: null }]]);
  });

  it("classifies nothing when Paul says not now", async () => {
    await post("/pipeline/backfill/check");
    await fake.asked;
    await post("/pipeline/backfill/cancel");
    await runner.settled();
    const view = JSON.parse((await get()).body);
    // Nothing was stored before the go-ahead, so nothing goes in the feed either.
    expect([view.phase, fake.classified, fake.records]).toEqual(["declined", false, []]);
  });

  it("lets an estimate nobody answers go, unstarted, after the time limit", async () => {
    vi.useFakeTimers();
    runner = makeRunner(60_000);
    runner.check();
    await fake.asked;
    await vi.advanceTimersByTimeAsync(60_000);
    await runner.settled();
    expect([(await runner.view()).phase, fake.classified]).toEqual(["expired", false]);
  });

  it("answers busy to a second check while one is under way", async () => {
    await post("/pipeline/backfill/check");
    const again = await post("/pipeline/backfill/check");
    expect([again.status, JSON.parse(again.body)]).toEqual([409, { error: "busy" }]);
  });

  it("refuses Start when nothing waits for it", async () => {
    const res = await post("/pipeline/backfill/start");
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_waiting" }]);
  });

  it("says Gmail reads are paused when the grant is switched off, not that it needs checking", async () => {
    fake.access = "paused";
    await post("/pipeline/backfill/check");
    await runner.settled();
    const view = JSON.parse((await get()).body);
    expect([view.phase, view.stop, fake.records]).toEqual(["stopped", "paused", []]);
  });

  it("says the grant gave no token, and records nothing", async () => {
    fake.access = "access";
    await post("/pipeline/backfill/check");
    await runner.settled();
    const view = JSON.parse((await get()).body);
    expect([view.phase, view.stop, fake.records]).toEqual(["stopped", "access", []]);
  });

  it("keeps the counts of a run that was held back, and says why by a code", async () => {
    const held = new Error("anthropic breaker open");
    held.name = "HeldBack";
    fake.throws = held;
    await post("/pipeline/backfill/check");
    await fake.asked;
    await post("/pipeline/backfill/start");
    await runner.settled();
    const res = await get();
    const view = JSON.parse(res.body);
    expect([
      view.phase,
      view.stop,
      view.counts.listed,
      fake.records,
      res.body.includes("breaker"),
    ]).toEqual(["stopped", "paused", 40, [{ finished: false, stop: "paused" }], false]);
  });
});
