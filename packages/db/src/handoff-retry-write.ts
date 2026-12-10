import { randomUUID } from "node:crypto";
import {
  ApplicationId,
  type CandidateId,
  err,
  ok,
  parseDomainEvent,
  type Result,
} from "@northstar/domain";
import { isSpanContextValid, trace } from "@opentelemetry/api";
import { sql } from "drizzle-orm";
import { gateNow, inSpan } from "./apply-write.js";
import type { Db } from "./db.js";
import { applyHandoffDone } from "./handoff-schema.js";
import { domainEvent } from "./schema.js";
import { transitionApplication } from "./transition-application.js";

// Paul's "Prepare it again" on a form's stop (NS-420, migration 0160). The run stopped on the
// job site's form and handed it to Paul; he sends the application back to be prepared instead:
//   1. the handoff is closed once, as `retry` when submit was never pressed (the form can't have
//      gone out) or `retry_not_sent` when it was, on his own word that it didn't go through;
//   2. the application moves needs_human → queued by `user` (reason code `handoff_retry`), keyed
//      per handoff, so the pipeline files a new round that waits for a new approval.
// The approval behind the stopped run stays spent: one claim per decision replays, ended. A
// trigger refuses `retry` after a press and either outcome at the account stage, and the move
// itself checks the handoff its key names, so no caller can send back a form that may have gone
// out without Paul's word (RES-006). Events carry ids and codes only.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type RetryHandoffRefusal =
  | { kind: "NotFound" }
  // An account step's handoff: "My account is ready" sends it back.
  | { kind: "AccountStage" }
  // Submit was pressed, or may have been, and Paul didn't say it didn't go through.
  | { kind: "MayHaveGone" }
  // Closed already, another way ("I submitted it", "I gave up").
  | { kind: "AlreadyResolved" }
  // The application no longer waits on Paul.
  | { kind: "NotNeedsHuman" };

// The move's key: one per handoff.
export const handoffRetryKey = (applicationId: string, handoffId: string): string =>
  `application:${applicationId}:handoff:${handoffId}:retry`;

const RETRY_OUTCOMES = ["retry", "retry_not_sent"];

type Facts = {
  applicationId: string;
  applicationStatus: string;
  stage: string;
  pressed: boolean;
  outcome: string | null;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// The handoff, its submission's press and its application, the handoff's row locked first and
// then the application's (the order resolving a handoff takes).
async function readFacts(
  tx: Tx,
  candidateId: CandidateId,
  handoffId: string,
): Promise<Facts | null> {
  const locked = (await tx.execute(sql`
    select h.id from apply_handoff h
    where h.id = ${handoffId} and h.candidate_id = ${candidateId}
    for update
  `)) as unknown as { rows: unknown[] };
  if (locked.rows.length === 0) return null;
  const result = (await tx.execute(sql`
    select s.application_id, a.status as application_status, h.stage, d.outcome,
      exists (select 1 from apply_submission_press p where p.submission_id = s.id) as pressed
    from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join application a on a.id = s.application_id
    left join apply_handoff_done d on d.handoff_id = h.id
    where h.id = ${handoffId} and h.candidate_id = ${candidateId}
    for update of a
  `)) as unknown as {
    rows: {
      application_id: string;
      application_status: string;
      stage: string;
      outcome: string | null;
      pressed: boolean;
    }[];
  };
  const row = result.rows[0];
  if (!row) return null;
  return {
    applicationId: row.application_id,
    applicationStatus: row.application_status,
    stage: row.stage,
    pressed: row.pressed,
    outcome: row.outcome,
  };
}

// Step 1: the handoff closed once, under its row lock. Null when it is closed as a retry now (by
// this call or an earlier one); otherwise why not.
async function closeForRetry(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
  notSent: boolean,
): Promise<Result<{ applicationId: string }, RetryHandoffRefusal>> {
  return db.transaction(async (tx) => {
    const facts = await readFacts(tx, candidateId, handoffId);
    if (!facts) return err({ kind: "NotFound" as const });
    if (facts.stage !== "form") return err({ kind: "AccountStage" as const });
    // A repeat: closed as a retry already, so only the move is replayed.
    if (facts.outcome !== null) {
      return RETRY_OUTCOMES.includes(facts.outcome)
        ? ok({ applicationId: facts.applicationId })
        : err({ kind: "AlreadyResolved" as const });
    }
    if (facts.applicationStatus !== "needs_human") return err({ kind: "NotNeedsHuman" as const });
    // After a press, only Paul's word that it didn't go through sends it back.
    if (facts.pressed && !notSent) return err({ kind: "MayHaveGone" as const });
    const outcome = facts.pressed ? "retry_not_sent" : "retry";
    const now = await gateNow(tx);
    await tx.insert(applyHandoffDone).values({ candidateId, handoffId, outcome, doneAt: now });
    const context = trace.getActiveSpan()?.spanContext();
    const parsed = parseDomainEvent({
      id: randomUUID(),
      candidateId,
      aggregate: `apply_handoff:${handoffId}`,
      type: "handoff.resolved",
      actor: "user",
      reason: "",
      inputsSummary: "",
      payload: { applicationId: facts.applicationId, outcome },
      links: [],
      traceId: context && isSpanContextValid(context) ? context.traceId : null,
      idempotencyKey: `apply_handoff:${handoffId}:resolved`,
      occurredAt: now,
    });
    // Every field is built here, so a bad event is a bug, not an input error.
    if (!parsed.ok) throw new Error(`invalid handoff event: ${parsed.error.fields.join(", ")}`);
    await tx.insert(domainEvent).values(parsed.value);
    return ok({ applicationId: facts.applicationId });
  });
}

export function retryHandoff(
  db: Db,
  input: {
    candidateId: CandidateId;
    handoffId: string;
    // Paul's own "It didn't go through": needed when submit was pressed, or may have been.
    notSent: boolean;
  },
): Promise<Result<{ applicationId: string; replayed: boolean }, RetryHandoffRefusal>> {
  // One span per press, with the outcome code only (OBS-001).
  return inSpan(
    "db.apply.handoff_retry",
    { "northstar.handoff.not_sent": String(input.notSent) },
    () => retryInner(db, input),
  );
}

async function retryInner(
  db: Db,
  input: { candidateId: CandidateId; handoffId: string; notSent: boolean },
): Promise<Result<{ applicationId: string; replayed: boolean }, RetryHandoffRefusal>> {
  const { candidateId, handoffId } = input;
  if (!UUID.test(handoffId)) return err({ kind: "NotFound" });
  const closed = await closeForRetry(db, candidateId, handoffId, input.notSent);
  if (!closed.ok) return closed;
  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: ApplicationId.parse(closed.value.applicationId),
    from: "needs_human",
    to: "queued",
    // Only Paul's signed-in path calls this: the move is his.
    actor: "user",
    reason: "",
    inputsSummary: "",
    links: [],
    reasonCode: "handoff_retry",
    idempotencyKey: handoffRetryKey(closed.value.applicationId, handoffId),
  });
  if (moved.ok) {
    return ok({ applicationId: closed.value.applicationId, replayed: moved.value.replayed });
  }
  // The application moved on meanwhile (withdrawn, say): it no longer waits on Paul.
  if (moved.error.kind === "StaleStatus") return err({ kind: "NotNeedsHuman" });
  throw new Error(`moving an application back to queued was refused: ${moved.error.kind}`);
}

// Whether Paul ever sent this application back from a form's stop (NS-420): either way it may
// have gone already, by Northstar's press (`retry_not_sent`, on his word that it didn't) or by his
// own hand on the site the card opened (`retry`, after "Open the site" or Pre-fill), so no rule
// sends a later round for him; it waits for his own OK, as the card says. Read-only; for the
// Gate's filing transaction and its commit-time check (migration 0160).
export async function applicationSentBackByPaul(
  db: Pick<Db, "execute">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  const result = (await db.execute(sql`
    select 1 as yes from apply_handoff_done d
    join apply_handoff h on h.id = d.handoff_id
    join apply_submission s on s.id = h.submission_id
    where d.candidate_id = ${candidateId} and s.application_id = ${applicationId}
      and d.outcome in ('retry', 'retry_not_sent')
    limit 1
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}
