import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import type { Db } from "./db.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { readRunTelemetryRows } from "./run-telemetry-read.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The run-telemetry reader (NS-546, ADR-0087) on PGlite. Ledger rows are written straight into the
// tables with triggers and foreign-key checks off (`session_replication_role = replica`, as other
// reader tests set up rows no write path makes in one step): the reader only reads, so how the rows
// got there doesn't matter. Synthetic ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let other: { candidateId: CandidateId; applicationId: string };

const NOW = new Date("2026-12-19T12:00:00Z");
const SINCE = new Date("2026-09-20T12:00:00Z");
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  const second = await seedApplication(db, "submitted");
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

// One attempt with its press and handoff, as the gateway and Paul would have left them.
async function attempt(opts: {
  owner?: { candidateId: CandidateId; applicationId: string };
  ats?: string;
  status: "in_progress" | "submitted" | "needs_human";
  reason?: string;
  pressed?: boolean;
  outcome?: string;
  startedAt?: Date;
}): Promise<void> {
  const owner = opts.owner ?? { candidateId, applicationId };
  const id = randomUUID();
  const startedAt = opts.startedAt ?? days(5);
  await db.insert(applySubmission).values({
    id,
    candidateId: owner.candidateId,
    applicationId: owner.applicationId,
    decisionId: randomUUID(),
    ats: opts.ats ?? "greenhouse",
    requisitionKey: `greenhouse:${id}`,
    idempotencyKey: `application:${owner.applicationId}:submit:${id}`,
    status: opts.status,
    reason: opts.reason ?? null,
    startedAt,
    finishedAt: opts.status === "in_progress" ? null : startedAt,
  });
  if (opts.pressed) {
    await db
      .insert(applySubmissionPress)
      .values({ submissionId: id, candidateId: owner.candidateId, pressedAt: startedAt });
  }
  if (opts.outcome !== undefined) {
    const [h] = await db
      .insert(applyHandoff)
      .values({
        candidateId: owner.candidateId,
        submissionId: id,
        applyUrl: "https://boards.greenhouse.io/example/jobs/1",
        createdAt: startedAt,
      })
      .returning({ id: applyHandoff.id });
    await db.insert(applyHandoffDone).values({
      candidateId: owner.candidateId,
      handoffId: h?.id ?? "",
      outcome: opts.outcome,
      doneAt: startedAt,
    });
  }
}

// A move to `submitted` as transitionApplication writes it, or (`created`) an application
// createApplication made already submitted, as Paul's "I applied outside Northstar" does.
async function submittedEvent(
  owner: { candidateId: CandidateId; applicationId: string },
  via: string,
  at: Date,
  kind: "moved" | "created" = "moved",
): Promise<void> {
  await db.insert(domainEvent).values({
    id: randomUUID(),
    candidateId: owner.candidateId,
    aggregate: `application:${owner.applicationId}`,
    type: kind === "created" ? "application.created" : "application.submitted",
    actor: "system",
    reason: "Submitted",
    inputsSummary: "",
    payload:
      kind === "created"
        ? { to: "submitted", submittedVia: via }
        : { from: "submitting", to: "submitted", submittedVia: via },
    links: [],
    idempotencyKey: randomUUID(),
    occurredAt: at,
  });
}

describe("readRunTelemetryRows", () => {
  it("gives each finished attempt in the window with its press and handoff outcome, codes only", async () => {
    await attempt({ status: "submitted", pressed: true, startedAt: days(3) });
    await attempt({
      ats: "generic",
      status: "needs_human",
      reason: "no_confirmation",
      pressed: true,
      outcome: "mail_confirmed",
      startedAt: days(2),
    });
    const rows = await readRunTelemetryRows(db, candidateId, SINCE);
    expect(rows.attempts).toEqual([
      {
        ats: "generic",
        status: "needs_human",
        reason: "no_confirmation",
        pressed: true,
        handoffOutcome: "mail_confirmed",
        startedAt: days(2),
      },
      {
        ats: "greenhouse",
        status: "submitted",
        reason: null,
        pressed: true,
        handoffOutcome: null,
        startedAt: days(3),
      },
    ]);
  });

  it("leaves out attempts still in progress, status conflicts and attempts before the window", async () => {
    await attempt({ status: "in_progress" });
    await attempt({ status: "needs_human", reason: "status_conflict" });
    await attempt({ status: "submitted", startedAt: days(120) });
    expect((await readRunTelemetryRows(db, candidateId, SINCE)).attempts).toEqual([]);
  });

  it("never gives another candidate's attempts or submissions", async () => {
    await attempt({ owner: other, status: "submitted", pressed: true });
    await submittedEvent(other, "auto", days(4));
    expect(await readRunTelemetryRows(db, candidateId, SINCE)).toEqual({
      attempts: [],
      submitted: [],
      capped: false,
    });
  });

  it("gives each submitted application's newest way out and its newest attempt's ATS", async () => {
    await attempt({ ats: "lever", status: "needs_human", reason: "captcha", startedAt: days(9) });
    await attempt({ ats: "ashby", status: "submitted", startedAt: days(8) });
    await submittedEvent({ candidateId, applicationId }, "approved", days(8));
    expect((await readRunTelemetryRows(db, candidateId, SINCE)).submitted).toEqual([
      { submittedVia: "approved", ats: "ashby", at: days(8) },
    ]);
  });

  it("counts an application Paul logged as applied outside Northstar, naming no ATS, and skips one sent before the window", async () => {
    await submittedEvent({ candidateId, applicationId }, "by_hand", days(6), "created");
    await submittedEvent(other, "auto", days(200));
    expect((await readRunTelemetryRows(db, candidateId, SINCE)).submitted).toEqual([
      { submittedVia: "by_hand", ats: null, at: days(6) },
    ]);
  });

  it("never counts an application created at another status", async () => {
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "application.created",
      actor: "system",
      reason: "Queued",
      inputsSummary: "",
      payload: { to: "queued" },
      links: [],
      idempotencyKey: randomUUID(),
      occurredAt: days(4),
    });
    expect((await readRunTelemetryRows(db, candidateId, SINCE)).submitted).toEqual([]);
  });

  it("keeps the newest rows and says so when the read reaches its limit", async () => {
    await attempt({ ats: "lever", status: "submitted", startedAt: days(9) });
    await attempt({ ats: "ashby", status: "submitted", startedAt: days(2) });
    const rows = await readRunTelemetryRows(db, candidateId, SINCE, 1);
    expect([rows.capped, rows.attempts.map((a) => a.ats)]).toEqual([true, ["ashby"]]);
  });

  it("says nothing was capped when the rows fit", async () => {
    await attempt({ status: "submitted" });
    expect((await readRunTelemetryRows(db, candidateId, SINCE, 1)).capped).toBe(false);
  });
});
