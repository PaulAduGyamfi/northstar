import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GenericApplicationPackage } from "@northstar/domain";
import {
  decideApprovals,
  requestApproval,
  setApprovalPolicies,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { setFeatureSetting } from "./feature-setting-write.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { candidate } from "./schema.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";
import { countApprovedWaiting, readWaitingToSend } from "./waiting-to-send-read.js";
import { recordWorkerHeartbeat } from "./worker-health-write.js";

// "Approved, waiting to send" (NS-384 slice 2) on PGlite: approved rounds are counted only while
// something stops sending, with the reason. Synthetic data only.

const T0 = new Date("2026-11-25T12:00:00Z");
const HOUR = 3_600_000;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let fx: PackageFixture;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, T0);
  await setApprovalPolicies(db, { candidateId, rules: [] });
  fx = await packageFixture(db, candidateId, { now: T0 });
});

afterEach(() => close());

async function fileRound(): Promise<string> {
  const filed = await fx.file({ packageId: randomUUID() });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

async function decide(requestId: string, decision: "approve" | "reject"): Promise<string> {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision,
    ...(decision === "reject" ? { reason: "Not for me" } : {}),
  });
  const result = decided.ok ? decided.value[0]?.result : undefined;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

// A general filler round, as requestGenericPackageApproval leaves it, stored after every other
// package (requeue-write.test.ts's helper).
async function fileGeneric(): Promise<string> {
  const sha = "b".repeat(64);
  const filed = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: sha,
    facts: null,
    actor: "system",
    idempotencyKey: randomUUID(),
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  await db.insert(genericApplicationPackage).values({
    candidateId,
    requestId: filed.value.requestId,
    applicationId: fx.applicationId,
    contentSha256: sha,
    package: { ats: "generic" } as unknown as GenericApplicationPackage,
    createdAt: new Date(Date.now() + HOUR),
  });
  return filed.value.requestId;
}

const later = () => setGateClock(db, new Date(T0.getTime() + HOUR));

// Sending on, unpaused and a browser pool beating ready: nothing stops a round.
async function sendingReady(): Promise<void> {
  await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
  await recordWorkerHeartbeat(db, candidateId, {
    queue: "apply-browser",
    enabled: true,
    startedAt: new Date(),
  });
}

describe("countApprovedWaiting (NS-384 slice 2)", () => {
  it("counts an approved round past its undo window", async () => {
    await decide(await fileRound(), "approve");
    await later();
    expect(await countApprovedWaiting(db, candidateId)).toBe(1);
  });

  it("leaves out a round still inside its undo window", async () => {
    await decide(await fileRound(), "approve");
    expect(await countApprovedWaiting(db, candidateId)).toBe(0);
  });

  it("leaves out a round waiting for a decision, or one turned down", async () => {
    const requestId = await fileRound();
    await later();
    const waiting = await countApprovedWaiting(db, candidateId);
    await decide(requestId, "reject");
    expect([waiting, await countApprovedWaiting(db, candidateId)]).toEqual([0, 0]);
  });

  it("leaves out an approved round that was withdrawn", async () => {
    const requestId = await fileRound();
    await decide(requestId, "approve");
    await later();
    const withdrawn = await withdrawApproval(db, {
      candidateId,
      requestId,
      by: "user",
    });
    if (!withdrawn.ok) throw new Error(withdrawn.error.kind);
    expect(await countApprovedWaiting(db, candidateId)).toBe(0);
  });
});

describe("countApprovedWaiting's newest round (NS-384 slice 2)", () => {
  it("leaves out an approval Paul undid", async () => {
    const decisionId = await decide(await fileRound(), "approve");
    const undone = await undoDecision(db, { candidateId, decisionId });
    if (!undone.ok) throw new Error(undone.error.kind);
    await later();
    expect(await countApprovedWaiting(db, candidateId)).toBe(0);
  });

  it("reads only the newest round: an older approval behind a newer round still waiting counts not", async () => {
    await decide(await fileRound(), "approve");
    await fileGeneric();
    await later();
    expect(await countApprovedWaiting(db, candidateId)).toBe(0);
  });

  it("counts an approved general filler round", async () => {
    await decide(await fileRound(), "reject");
    await decide(await fileGeneric(), "approve");
    await later();
    expect(await countApprovedWaiting(db, candidateId)).toBe(1);
  });
});

describe("readWaitingToSend (NS-384 slice 2)", () => {
  it("says sending is off while approved rounds wait and sending is off", async () => {
    await decide(await fileRound(), "approve");
    await later();
    expect(await readWaitingToSend(db, candidateId, { apply_browser: "off" })).toEqual({
      count: 1,
      why: "sending_off",
    });
  });

  it("names the pause first when Paul paused sending", async () => {
    await decide(await fileRound(), "approve");
    await later();
    await sendingReady();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "Pausing for now",
    });
    expect(await readWaitingToSend(db, candidateId)).toEqual({ count: 1, why: "paused" });
  });

  it("says the browser isn't ready when sending is on but no pool beats", async () => {
    await decide(await fileRound(), "approve");
    await later();
    await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
    expect(await readWaitingToSend(db, candidateId)).toEqual({ count: 1, why: "browser" });
  });

  it("shows nothing while sending can run, even with approved rounds", async () => {
    await decide(await fileRound(), "approve");
    await later();
    await sendingReady();
    expect(await readWaitingToSend(db, candidateId)).toEqual({ count: 0, why: null });
  });

  it("shows nothing while sending is off but no approved round waits", async () => {
    await fileRound();
    expect(await readWaitingToSend(db, candidateId, { apply_browser: "off" })).toEqual({
      count: 0,
      why: null,
    });
  });
});
