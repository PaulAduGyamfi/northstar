import { createHash, randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission, applySubmissionPress, submissionDiagnostic } from "./apply-schema.js";
import type { Db } from "./db.js";
import { readFailureEvidenceRows, recordEvidenceExport } from "./failure-evidence.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The failure-evidence reader (NS-550, ADR-0089) on PGlite. Ledger rows are written straight into
// the tables with triggers and foreign-key checks off, as the run-telemetry reader's test does: the
// reader only reads. Synthetic ids and marker strings only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let other: { candidateId: CandidateId; applicationId: string };

const NOW = new Date("2026-12-19T12:00:00Z");
const SINCE = new Date("2026-11-19T12:00:00Z");
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
// Strings that must never leave the database through the export.
const PIXELS = "MARKER-SCREENSHOT-PIXELS";
const REQUISITION = "MARKER-REQUISITION";
const IDEMPOTENCY = "MARKER-IDEMPOTENCY";

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  const second = await seedApplication(db, "needs_human");
  other = {
    candidateId: CandidateId.parse(second.candidateId),
    applicationId: second.applicationId,
  };
  await db.execute(sql`set session_replication_role = replica`);
});

afterEach(async () => {
  await db.execute(sql`reset session_replication_role`);
  await close();
});

// One stopped attempt with whatever was recorded about it. Returns its id.
async function stop(opts: {
  owner?: { candidateId: CandidateId; applicationId: string };
  status?: "submitted" | "needs_human";
  reason?: string;
  diagnostic?: boolean;
  screenshot?: boolean;
  pressed?: boolean;
  handoff?: "none" | "open" | string;
  startedAt?: Date;
}): Promise<string> {
  const owner = opts.owner ?? { candidateId, applicationId };
  const id = randomUUID();
  const startedAt = opts.startedAt ?? days(3);
  const status = opts.status ?? "needs_human";
  const reason = status === "needs_human" ? (opts.reason ?? "form_changed") : null;
  await db.insert(applySubmission).values({
    id,
    candidateId: owner.candidateId,
    applicationId: owner.applicationId,
    decisionId: randomUUID(),
    ats: "greenhouse",
    requisitionKey: `${REQUISITION}:${id}`,
    idempotencyKey: `${IDEMPOTENCY}:${id}`,
    status,
    reason,
    startedAt,
    finishedAt: startedAt,
  });
  if (opts.diagnostic) {
    const png = opts.screenshot ? Buffer.from(PIXELS) : null;
    await db.insert(submissionDiagnostic).values({
      candidateId: owner.candidateId,
      submissionId: id,
      reason: reason ?? "form_changed",
      steps: [
        { step: "open", outcome: "done" },
        { step: "fill", outcome: "changed" },
      ],
      screenshotPng: png,
      screenshotSha256: png ? createHash("sha256").update(png).digest("hex") : null,
      capturedAt: startedAt,
    });
  }
  if (opts.pressed) {
    await db
      .insert(applySubmissionPress)
      .values({ submissionId: id, candidateId: owner.candidateId, pressedAt: startedAt });
  }
  if (opts.handoff !== undefined && opts.handoff !== "none") {
    const [h] = await db
      .insert(applyHandoff)
      .values({
        candidateId: owner.candidateId,
        submissionId: id,
        applyUrl: "https://boards.greenhouse.io/example/jobs/1",
        createdAt: startedAt,
      })
      .returning({ id: applyHandoff.id });
    if (opts.handoff !== "open") {
      await db.insert(applyHandoffDone).values({
        candidateId: owner.candidateId,
        handoffId: h?.id ?? "",
        outcome: opts.handoff,
        doneAt: startedAt,
      });
    }
  }
  return id;
}

describe("readFailureEvidenceRows (NS-550)", () => {
  it("gives a stopped attempt's codes, the screenshot's hash, the press and the handoff's outcome", async () => {
    const id = await stop({
      diagnostic: true,
      screenshot: true,
      pressed: true,
      handoff: "gave_up",
    });
    const { rows, stoppedInWindow, capped } = await readFailureEvidenceRows(db, candidateId, SINCE);
    expect({ rows, stoppedInWindow, capped }).toEqual({
      rows: [
        {
          submissionId: id,
          ats: "greenhouse",
          reason: "form_changed",
          steps: [
            { step: "open", outcome: "done" },
            { step: "fill", outcome: "changed" },
          ],
          screenshotSha256: createHash("sha256").update(Buffer.from(PIXELS)).digest("hex"),
          pressed: true,
          handoffOutcome: "gave_up",
          startedAt: days(3),
          finishedAt: days(3),
        },
      ],
      stoppedInWindow: 1,
      capped: false,
    });
  });

  it("never reads the screenshot's bytes, the keys, or the application and decision ids", async () => {
    await stop({ diagnostic: true, screenshot: true, pressed: true, handoff: "open" });
    const [decision] = await db
      .select({ id: applySubmission.decisionId })
      .from(applySubmission)
      .where(eq(applySubmission.candidateId, candidateId));
    const text = JSON.stringify(await readFailureEvidenceRows(db, candidateId, SINCE));
    expect([
      text.includes(PIXELS),
      text.includes(REQUISITION),
      text.includes(IDEMPOTENCY),
      text.includes(applicationId),
      text.includes(decision?.id ?? "missing"),
    ]).toEqual([false, false, false, false, false]);
  });

  it("reads an open handoff as open, no handoff as null and no diagnostic as no steps", async () => {
    const open = await stop({ handoff: "open", startedAt: days(2) });
    const none = await stop({ handoff: "none", startedAt: days(1) });
    const { rows } = await readFailureEvidenceRows(db, candidateId, SINCE);
    expect(
      rows.map((r) => [r.submissionId, r.handoffOutcome, r.steps, r.screenshotSha256, r.pressed]),
    ).toEqual([
      [none, null, null, null, false],
      [open, "open", null, null, false],
    ]);
  });

  it("reads only the candidate's own stopped attempts in the window", async () => {
    const mine = await stop({});
    await stop({ owner: other });
    await stop({ status: "submitted" });
    await stop({ startedAt: days(40) });
    const { rows, stoppedInWindow } = await readFailureEvidenceRows(db, candidateId, SINCE);
    expect([rows.map((r) => r.submissionId), stoppedInWindow]).toEqual([[mine], 1]);
  });

  it("keeps the newest up to the limit, says it was capped and still counts every stop", async () => {
    await stop({ startedAt: days(5) });
    const middle = await stop({ startedAt: days(4) });
    const newest = await stop({ startedAt: days(3) });
    const { rows, stoppedInWindow, capped } = await readFailureEvidenceRows(
      db,
      candidateId,
      SINCE,
      2,
    );
    expect([rows.map((r) => r.submissionId), stoppedInWindow, capped]).toEqual([
      [newest, middle],
      3,
      true,
    ]);
  });
});

describe("recordEvidenceExport (NS-550)", () => {
  const SHA = "a".repeat(64);

  it("writes one evidence.exported event by user with numbers and the hash only", async () => {
    await db.execute(sql`reset session_replication_role`);
    const done = await recordEvidenceExport(
      db,
      candidateId,
      { days: 30, items: 2, capped: false, bundleSha256: SHA },
      NOW,
    );
    const events = await db
      .select({
        aggregate: domainEvent.aggregate,
        actor: domainEvent.actor,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "evidence.exported")),
      );
    expect([done, events]).toEqual([
      { ok: true },
      [
        {
          aggregate: `candidate:${candidateId}`,
          actor: "user",
          payload: { days: 30, items: 2, capped: false, bundleSha256: SHA },
        },
      ],
    ]);
  });

  it("records two exports as two events", async () => {
    await db.execute(sql`reset session_replication_role`);
    const done = { days: 30, items: 0, capped: false, bundleSha256: SHA };
    await recordEvidenceExport(db, candidateId, done, NOW);
    await recordEvidenceExport(db, candidateId, done, NOW);
    const events = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.type, "evidence.exported"));
    expect(events.length).toBe(2);
  });

  it("refuses a hash that isn't one and stores nothing", async () => {
    await db.execute(sql`reset session_replication_role`);
    const done = await recordEvidenceExport(
      db,
      candidateId,
      { days: 30, items: 0, capped: false, bundleSha256: "not-a-hash" },
      NOW,
    );
    const events = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.type, "evidence.exported"));
    expect([done, events.length]).toEqual([{ ok: false, error: { kind: "InvalidInput" } }, 0]);
  });
});
