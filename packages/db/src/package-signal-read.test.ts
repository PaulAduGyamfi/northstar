import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applicationPackage } from "./application-package-schema.js";
import { applySubmission } from "./apply-schema.js";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import {
  decideApprovals,
  requestApproval,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { workerLoopPass } from "./loop-pass-schema.js";
import { readPackageSignals } from "./package-signal-read.js";
import { packageSignalCursor } from "./package-signal-schema.js";
import { readApplicationPickups } from "./pickup-read.js";
import { listApplications, readApplicationTimeline } from "./pipeline-read.js";
import { application } from "./schema.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The relay's read of settled package outcomes (NS-213 slice 2), on PGlite. Synthetic ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

const T0 = new Date("2026-11-20T10:00:00Z");
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);
const sha = (c: string) => c.repeat(64);

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, T0);
});
afterEach(() => close());

// One filed package round: the Gate request and its stored package, as requestPackageApproval
// leaves them. Returns the request id.
async function fileRound(hash: string, generic = false, createdAt?: Date): Promise<string> {
  const filed = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${hash.slice(0, 8)}-0000-4000-8000-000000000001`,
    contentSha256: hash,
    facts: null,
    actor: "system",
    idempotencyKey: `package:${hash}`,
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  // A general filler round (NS-316) is stored in its own table.
  await db.insert(generic ? genericApplicationPackage : applicationPackage).values({
    candidateId,
    requestId: filed.value.requestId,
    applicationId,
    contentSha256: hash,
    ...(createdAt ? { createdAt } : {}),
    package: (generic ? { ats: "generic" } : { synthetic: true }) as never,
  });
  return filed.value.requestId;
}

async function decide(requestId: string, decision: "approve" | "reject"): Promise<string> {
  const d = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision,
    ...(decision === "reject" ? { reason: "Not this one" } : {}),
  } as Parameters<typeof decideApprovals>[1]);
  const outcome = d.ok ? d.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not decided");
  return outcome.value.decisionId;
}

describe("readPackageSignals", () => {
  it("previews each upcoming check of the same effective approval without advancing the worker's cursor", async () => {
    const now = Date.now();
    const pass = new Date(now - 25_000);
    const preview = (requestId: string) =>
      readApplicationPickups(db, candidateId, {
        queued: [],
        approved: [{ applicationId, requestId }],
      });
    await db.insert(workerLoopPass).values({
      candidateId,
      loop: "decision_relay",
      outcome: "ran",
      lastPassAt: pass,
    });
    // The two-minute undo window ends ten seconds after the last relay.
    await setGateClock(db, new Date(pass.getTime() - 110_000));
    const request = await fileRound(sha("e"), true);
    await decide(request, "approve");
    expect(await preview(request)).toEqual(new Map());
    await setGateClock(db, new Date(now));
    expect(await preview(request)).toEqual(
      new Map([[applicationId, new Date(pass.getTime() + 60_000)]]),
    );
    expect(await db.select().from(packageSignalCursor)).toEqual([]);
    expect(await readPackageSignals(db, candidateId)).toHaveLength(1);
    // A pass can skip an approval. Only the same round on the next page gets another check.
    await db.update(workerLoopPass).set({ lastPassAt: new Date(now) });
    expect(await preview(request)).toEqual(new Map([[applicationId, new Date(now + 60_000)]]));
    expect(await preview(randomUUID())).toEqual(new Map());
    await db.update(workerLoopPass).set({ lastPassAt: new Date(now - 70_000) });
    expect(await preview(request)).toEqual(new Map());
    expect((await db.select().from(packageSignalCursor))[0]?.lastRequestId).toBe(request);
  });

  it("shows the gateway claim time on both views without reusing it on a new approval", async () => {
    const decisionId = await decide(await fileRound(sha("a")), "approve");
    await db.insert(applySubmission).values({
      candidateId,
      applicationId,
      decisionId,
      ats: "greenhouse",
      requisitionKey: "greenhouse:example",
      idempotencyKey: "example-submit",
      status: "in_progress",
      startedAt: minutes(3),
    });
    for (const status of ["submitting", "submitted", "awaiting_approval"]) {
      await db.update(application).set({ status }).where(eq(application.id, applicationId));
      const time = status === "awaiting_approval" ? null : minutes(3);
      expect((await listApplications(db, candidateId))[0]?.pickedUpAt).toEqual(time);
      expect(
        (await readApplicationTimeline(db, candidateId, applicationId))?.application.pickedUpAt,
      ).toEqual(time);
    }
  });

  it("leaves out a decision inside its undo window, then relays the approval once it takes effect", async () => {
    const requestId = await fileRound(sha("a"));
    const decisionId = await decide(requestId, "approve");
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
    await setGateClock(db, minutes(3));
    expect(await readPackageSignals(db, candidateId)).toEqual([
      { kind: "approval", applicationId, packageSha256: sha("a"), decisionId },
    ]);
  });

  it("relays an effective rejection and a withdrawal as withdrawn", async () => {
    const rejected = await fileRound(sha("b"));
    await decide(rejected, "reject");
    const withdrawn = await fileRound(sha("c"));
    await withdrawApproval(db, { candidateId, requestId: withdrawn, by: "user" });
    await setGateClock(db, minutes(3));
    const signals = await readPackageSignals(db, candidateId);
    expect(signals).toHaveLength(2);
    expect(signals).toEqual(
      expect.arrayContaining([
        { kind: "withdrawn", applicationId, packageSha256: sha("b") },
        { kind: "withdrawn", applicationId, packageSha256: sha("c") },
      ]),
    );
  });

  it("relays an approval withdrawn after it took effect as withdrawn", async () => {
    const requestId = await fileRound(sha("9"));
    await decide(requestId, "approve");
    await setGateClock(db, minutes(3));
    await withdrawApproval(db, { candidateId, requestId, by: "user" });
    expect(await readPackageSignals(db, candidateId)).toEqual([
      { kind: "withdrawn", applicationId, packageSha256: sha("9") },
    ]);
  });

  it("never relays an undone decision, and relays the new one once it takes effect", async () => {
    const requestId = await fileRound(sha("d"));
    const first = await decide(requestId, "approve");
    await undoDecision(db, { candidateId, decisionId: first });
    await setGateClock(db, minutes(3));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
    const second = await decide(requestId, "approve");
    await setGateClock(db, minutes(6));
    expect(await readPackageSignals(db, candidateId)).toEqual([
      { kind: "approval", applicationId, packageSha256: sha("d"), decisionId: second },
    ]);
  });

  it("leaves out a request still waiting for a decision", async () => {
    await fileRound(sha("e"));
    await setGateClock(db, minutes(3));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
  });

  it("leaves out a completed application outcome older than the window", async () => {
    const completed = await seedApplication(db, "submitted");
    candidateId = CandidateId.parse(completed.candidateId);
    applicationId = completed.applicationId;
    await decide(await fileRound(sha("f")), "approve");
    await setGateClock(db, minutes(8 * 24 * 60));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
  });

  it("gives another candidate none of this candidate's outcomes", async () => {
    const decisionId = await decide(await fileRound(sha("1")), "approve");
    await setGateClock(db, minutes(3));
    const other = await seedApplication(db, "awaiting_approval");
    expect([
      await readPackageSignals(db, CandidateId.parse(other.candidateId)),
      await readPackageSignals(db, candidateId),
    ]).toEqual([[], [{ kind: "approval", applicationId, packageSha256: sha("1"), decisionId }]]);
  });

  it("leaves out an approval of another kind of request", async () => {
    const reply = await requestApproval(db, {
      candidateId,
      kind: "email_reply",
      subject: "email:00000000-0000-4000-8000-0000000000e1",
      contentSha256: sha("2"),
      facts: null,
      actor: "system",
      idempotencyKey: "reply:0001",
    });
    if (!reply.ok) throw new Error(reply.error.kind);
    await decide(reply.value.requestId, "approve");
    await setGateClock(db, minutes(3));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
  });

  it("relays a general filler round's approval and rejection, as for any round (NS-316 slice 8c)", async () => {
    const approved = await fileRound(sha("a"), true);
    const rejected = await fileRound(sha("b"), true);
    const decisionId = await decide(approved, "approve");
    await decide(rejected, "reject");
    await setGateClock(db, minutes(3));
    const signals = await readPackageSignals(db, candidateId);
    expect(signals.sort((x, y) => x.packageSha256.localeCompare(y.packageSha256))).toEqual([
      { kind: "approval", applicationId, packageSha256: sha("a"), decisionId },
      { kind: "withdrawn", applicationId, packageSha256: sha("b") },
    ]);
  });
  it("cycles through a backlog across reader restarts and revisits earlier pages", async () => {
    // Bulk synthetic fixtures keep the backlog test focused on pagination, not 205 Gate calls.
    const fixtures = Array.from({ length: 205 }, (_, i) => ({
      id: randomUUID(),
      hash: i.toString(16).padStart(8, "0") + "0".repeat(56),
    }));
    const expected = new Set(fixtures.map((row) => row.hash));
    await db.insert(approvalRequest).values(
      fixtures.map((row) => ({
        id: row.id,
        candidateId,
        kind: "application_package",
        subject: `application_package:${row.id}`,
        contentSha256: row.hash,
        actor: "system",
        idempotencyKey: `backlog:${row.id}`,
        requestedAt: T0,
      })),
    );
    await db.insert(applicationPackage).values(
      fixtures
        .filter((_, i) => i % 2 === 0)
        .map((row) => ({
          candidateId,
          requestId: row.id,
          applicationId,
          contentSha256: row.hash,
          package: { synthetic: true } as never,
        })),
    );
    await db.insert(genericApplicationPackage).values(
      fixtures
        .filter((_, i) => i % 2 === 1)
        .map((row) => ({
          candidateId,
          requestId: row.id,
          applicationId,
          contentSha256: row.hash,
          package: { ats: "generic" } as never,
        })),
    );
    await db.insert(approvalDecision).values(
      fixtures.map((row) => ({
        candidateId,
        requestId: row.id,
        decision: "approved",
        decidedBy: "user",
        decidedAt: T0,
        effectiveAt: minutes(2),
      })),
    );
    await setGateClock(db, minutes(3));
    const first = await readPackageSignals(db, candidateId);
    expect(first).toHaveLength(200);
    const other = await seedApplication(db, "awaiting_approval");
    expect(await readPackageSignals(db, CandidateId.parse(other.candidateId))).toEqual([]);
    // A fresh reader sees the durable database position, not a process-local offset.
    const restartedReader = (id: CandidateId) => readPackageSignals(db, id);
    const second = await restartedReader(candidateId);
    expect(second).toHaveLength(5);
    expect(new Set([...first, ...second].map((s) => s.packageSha256))).toEqual(expected);
    // No delivery mark: a failed send or a workflow that starts late is seen again.
    expect(await restartedReader(candidateId)).toEqual(first);
    expect(await restartedReader(candidateId)).toEqual(second);
  });
});

describe("long outage recovery", () => {
  it("retains an old active approval on every cycle until its workflow starts", async () => {
    const decisionId = await decide(await fileRound(sha("7")), "approve");
    await setGateClock(db, minutes(30 * 24 * 60));
    const expected = [{ kind: "approval", applicationId, packageSha256: sha("7"), decisionId }];
    expect(await readPackageSignals(db, candidateId)).toEqual(expected);
    expect(await readPackageSignals(db, candidateId)).toEqual(expected);
  });
  it("does not revive an old round once a submission was claimed", async () => {
    const decisionId = await decide(await fileRound(sha("8")), "approve");
    await setGateClock(db, minutes(3));
    await db.insert(applySubmission).values({
      candidateId,
      applicationId,
      decisionId,
      ats: "greenhouse",
      requisitionKey: "greenhouse:example",
      idempotencyKey: "example-submit",
      status: "in_progress",
      startedAt: minutes(3),
    });
    await setGateClock(db, minutes(30 * 24 * 60));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
  });
  it("never relays an old undone approval and preserves withdrawal precedence", async () => {
    const requestId = await fileRound(sha("6"));
    const decisionId = await decide(requestId, "approve");
    await undoDecision(db, { candidateId, decisionId });
    await setGateClock(db, minutes(30 * 24 * 60));
    expect(await readPackageSignals(db, candidateId)).toEqual([]);
    await withdrawApproval(db, { candidateId, requestId, by: "user" });
    await setGateClock(db, minutes(60 * 24 * 60));
    expect(await readPackageSignals(db, candidateId)).toEqual([
      { kind: "withdrawn", applicationId, packageSha256: sha("6") },
    ]);
  });
});

it("keeps an older superseded approval out even when the newer package uses another adapter", async () => {
  await decide(await fileRound(sha("4"), false, T0), "approve");
  const newest = await fileRound(sha("5"), true, minutes(1));
  await setGateClock(db, minutes(30 * 24 * 60));
  expect(await readPackageSignals(db, candidateId)).toEqual([]);
  const decisionId = await decide(newest, "approve");
  await setGateClock(db, minutes(60 * 24 * 60));
  expect(await readPackageSignals(db, candidateId)).toEqual([
    { kind: "approval", applicationId, packageSha256: sha("5"), decisionId },
  ]);
});
