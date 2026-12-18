import {
  applicationPackageSchema,
  type Db,
  decideApprovals,
  listOpenDeadLetters,
  type PackageSignal,
  readPackageSignals,
  requestApproval,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TemporalPort } from "../client.js";
import { createRelayActivities } from "./relay.js";

// The package decision relay's activities (NS-213 slice 2) on a fake Temporal and fake reads;
// the dead letter on PGlite. Synthetic ids only.

const APP = "00000000-0000-4000-8000-0000000000a1";
const DECISION = "00000000-0000-4000-8000-0000000000d1";
const sha = (c: string) => c.repeat(64);
const id = (c: string) => `submission:${APP}:${sha(c)}`;

let db: Db;
let close: () => Promise<void>;
let candidateId: string;
let dbApplicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = seeded.candidateId;
  dbApplicationId = seeded.applicationId;
});
afterEach(() => close());

// A Temporal whose runs are listed as waiting, decided, or (absent) not running.
function fakeTemporal(runs: Record<string, "waiting" | "decided">, endOnSignal = false) {
  const signals: unknown[] = [];
  const port: TemporalPort = {
    start: async () => ({ started: false }),
    async signal(workflowId, signal, args) {
      if (endOnSignal || runs[workflowId] === undefined) return { delivered: false };
      signals.push({ workflowId, signal, args });
      return { delivered: true };
    },
    waiting: async (workflowId) => runs[workflowId] === "waiting",
    known: async (workflowId) => runs[workflowId] !== undefined,
  };
  return { port, signals };
}

const approval = (c: string): PackageSignal => ({
  kind: "approval",
  applicationId: APP,
  packageSha256: sha(c),
  decisionId: DECISION,
});
const withdrawn = (c: string): PackageSignal => ({
  kind: "withdrawn",
  applicationId: APP,
  packageSha256: sha(c),
});

describe("the relayPackageDecisions activity", () => {
  it("sends each waiting run its outcome and skips runs that ended, decided or never started", async () => {
    const t = fakeTemporal({ [id("a")]: "waiting", [id("b")]: "waiting", [id("c")]: "decided" });
    const read = async () => [approval("a"), withdrawn("b"), approval("c"), withdrawn("d")];
    const activities = createRelayActivities(read, () => t.port, db);
    expect(await activities.relayPackageDecisions({ candidateId })).toEqual({
      signalled: 2,
      skipped: 2,
      failed: 0,
    });
    expect(t.signals).toEqual([
      { workflowId: id("a"), signal: "approval", args: [{ decisionId: DECISION }] },
      { workflowId: id("b"), signal: "withdrawn", args: [] },
    ]);
  });

  it("retries a failed delivery and a late-started workflow when their page returns", async () => {
    let page = 0;
    const reads = [[approval("a")], [approval("b")]];
    const runs: Record<string, "waiting" | "decided"> = {};
    const t = fakeTemporal(runs);
    const activities = () =>
      createRelayActivities(
        async () => reads[page++ % 2] ?? [],
        () => t.port,
        db,
      );
    expect((await activities().relayPackageDecisions({ candidateId })).skipped).toBe(1);
    runs[id("a")] = "waiting";
    runs[id("b")] = "waiting";
    const originalSignal = t.port.signal;
    t.port.signal = async () => {
      throw new Error("connection lost");
    };
    await expect(activities().relayPackageDecisions({ candidateId })).rejects.toThrow(
      "1 of the pass's rounds failed",
    );
    t.port.signal = originalSignal;
    // A new activity instance has no process-local delivery suppression.
    expect((await activities().relayPackageDecisions({ candidateId })).signalled).toBe(1);
    expect((await activities().relayPackageDecisions({ candidateId })).signalled).toBe(1);
    expect(t.signals).toHaveLength(2);
  });

  it("counts a run that ended between the check and the signal as skipped", async () => {
    const t = fakeTemporal({ [id("a")]: "waiting" }, true);
    const activities = createRelayActivities(
      async () => [approval("a")],
      () => t.port,
      db,
    );
    expect(await activities.relayPackageDecisions({ candidateId })).toEqual({
      signalled: 0,
      skipped: 1,
      failed: 0,
    });
  });

  it("reads the named candidate's outcomes", async () => {
    const seen: string[] = [];
    const t = fakeTemporal({});
    const read = async (c: CandidateId) => {
      seen.push(c);
      return [];
    };
    await createRelayActivities(read, () => t.port, db).relayPackageDecisions({ candidateId });
    expect(seen).toEqual([candidateId]);
  });

  it("fails a pass whose read throws by the error's class only, still retryable", async () => {
    const boom = new Error("duplicate key (email)=(jane@example.com)");
    const t = fakeTemporal({});
    const failing = createRelayActivities(
      async () => {
        throw boom;
      },
      () => t.port,
      db,
    );
    await expect(failing.relayPackageDecisions({ candidateId })).rejects.toMatchObject({
      message: "Error",
      type: "StepError",
      nonRetryable: false,
    });
  });

  it("refuses a candidate id that isn't a uuid, without retry, before reading", async () => {
    let called = false;
    const t = fakeTemporal({});
    const activities = createRelayActivities(
      async () => {
        called = true;
        return [];
      },
      () => t.port,
      db,
    );
    const failure = await activities
      .relayPackageDecisions({ candidateId: "nope" })
      .catch((error: unknown) => error);
    expect([failure, called]).toEqual([
      expect.objectContaining({ type: "InvalidInput", nonRetryable: true }),
      false,
    ]);
  });

  it("refuses, without retry, an outcome whose ids aren't ids", async () => {
    const t = fakeTemporal({ [`submission:${APP}:${sha("a")}`]: "waiting" });
    const bad = { ...approval("a"), decisionId: "nope" };
    const activities = createRelayActivities(
      async () => [bad],
      () => t.port,
      db,
    );
    const failure = await activities
      .relayPackageDecisions({ candidateId })
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ type: "InvalidInput", nonRetryable: true });
  });
});

describe("a pass with a failing round", () => {
  it("still signals every other round, then fails the pass with the counts", async () => {
    const t = fakeTemporal({ [id("a")]: "waiting", [id("c")]: "waiting" });
    const port: TemporalPort = {
      ...t.port,
      waiting: async (workflowId) => {
        if (workflowId === id("b")) throw new Error("query failed");
        return t.port.waiting(workflowId);
      },
    };
    const read = async () => [approval("a"), approval("b"), withdrawn("c")];
    const failure = await createRelayActivities(read, () => port, db)
      .relayPackageDecisions({ candidateId })
      .catch((error: unknown) => error);
    expect([failure, (t.signals as { workflowId: string }[]).map((x) => x.workflowId)]).toEqual([
      expect.objectContaining({
        type: "RelayRoundsFailed",
        message: "1 of the pass's rounds failed",
        nonRetryable: false,
        details: [{ signalled: 2, skipped: 0, failed: 1 }],
      }),
      [id("a"), id("c")],
    ]);
  });
});

describe("the recordRelayFailure activity", () => {
  it("records a failed pass as one dead letter, even when called twice", async () => {
    const t = fakeTemporal({});
    const activities = createRelayActivities(
      async () => [],
      () => t.port,
      db,
    );
    const key = "signal_relay:00000000-0000-4000-8000-0000000000c1";
    await activities.recordRelayFailure({ candidateId, key });
    await activities.recordRelayFailure({ candidateId, key });
    expect(await listOpenDeadLetters(db, CandidateId.parse(candidateId))).toEqual([
      expect.objectContaining({
        kind: "apply.signal_relay",
        subject: `candidate:${candidateId}`,
        reasonCode: "relay_failed",
        attempts: 3,
      }),
    ]);
  });
});

it("reconciles a real saved month-old decision when its workflow starts late, then skips its completed run", async () => {
  const cid = CandidateId.parse(candidateId);
  await setGateClock(db, new Date("2026-11-01T00:00:00Z"));
  const filed = await requestApproval(db, {
    candidateId: cid,
    kind: "application_package",
    subject: `application_package:${dbApplicationId}`,
    contentSha256: sha("a"),
    facts: null,
    actor: "system",
    idempotencyKey: "old-round-fixture",
  });
  if (!filed.ok) throw new Error("fixture request failed");
  await db.insert(applicationPackageSchema.applicationPackage).values({
    candidateId: cid,
    applicationId: dbApplicationId,
    requestId: filed.value.requestId,
    contentSha256: sha("a"),
    package: { synthetic: true } as never,
  });
  const decision = await decideApprovals(db, {
    candidateId: cid,
    requestIds: [filed.value.requestId],
    decision: "approve",
  });
  const result = decision.ok ? decision.value[0]?.result : null;
  if (!result?.ok) throw new Error("fixture decision failed");
  await setGateClock(db, new Date("2026-12-01T00:00:00Z"));
  const workflowId = `submission:${dbApplicationId}:${sha("a")}`;
  const runs: Record<string, "waiting" | "decided"> = {};
  const t = fakeTemporal(runs);
  const activities = createRelayActivities(
    (id) => readPackageSignals(db, id),
    () => t.port,
    db,
  );
  expect(await activities.relayPackageDecisions({ candidateId })).toEqual({
    signalled: 0,
    skipped: 1,
    failed: 0,
  });
  runs[workflowId] = "waiting";
  expect(await activities.relayPackageDecisions({ candidateId })).toEqual({
    signalled: 1,
    skipped: 0,
    failed: 0,
  });
  expect(t.signals).toEqual([
    { workflowId, signal: "approval", args: [{ decisionId: result.value.decisionId }] },
  ]);
  runs[workflowId] = "decided";
  expect(await activities.relayPackageDecisions({ candidateId })).toEqual({
    signalled: 0,
    skipped: 1,
    failed: 0,
  });
  expect(t.signals).toHaveLength(1);
});
