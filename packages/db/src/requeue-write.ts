import { ApplicationId, type CandidateId, err, ok, type Result } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { transitionApplication } from "./transition-application.js";

// "Prepare it again" (NS-293, supersedes #474): Paul sends an application whose package he turned
// down back to `queued`, so the next pipeline run prepares a new round (a new package id,
// `packageIdFor`). By hand only: a rejection never re-queues an application on its own. The
// turned-down request stays rejected and is never replayed; the new round is a new package under a
// new id, built from the inputs as they are then (it may be the same content if Paul changed
// nothing), and the Gate keeps it waiting for him: a policy never approves a round of an
// application he turned down before (requestApprovalWithFacts, applicationDeclinedBefore).

export type RequeueRefusal =
  | { kind: "NotFound" }
  // Not waiting at the Gate with a turned-down package: its newest package isn't rejected, the
  // rejection is still in its undo window, or the application has moved on.
  | { kind: "NotTurnedDown" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The application's status and, when it waits at the Gate with a turned-down package, that
// package's request id: its newest stored package (an edit stores a new one, NS-203 slice 4; a
// general filler package counts too, NS-316, so an older round behind it is never the one read)
// whose request has a live rejection that took effect by the Gate's clock and no withdrawal.
// The same read the starter uses for open rounds (readPipelineWork), turned the other way.
async function turnedDown(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ found: boolean; status: string | null; requestId: string | null }> {
  // The same cast as pipeline-state-read.ts: both drivers hand back `{ rows }`.
  const result = (await db.execute(sql`
    select a.status,
      (select p.request_id from (
         select request_id, candidate_id, application_id, created_at, id from application_package
         union all
         select request_id, candidate_id, application_id, created_at, id
         from generic_application_package) p
       where p.candidate_id = a.candidate_id and p.application_id = a.id
       order by p.created_at desc, p.id desc limit 1) as request_id
    from application a
    where a.id = ${applicationId} and a.candidate_id = ${candidateId}
  `)) as unknown as { rows: { status: string; request_id: string | null }[] };
  const row = result.rows[0];
  if (!row) return { found: false, status: null, requestId: null };
  if (row.status !== "awaiting_approval" || row.request_id === null) {
    return { found: true, status: row.status, requestId: null };
  }
  const rejected = (await db.execute(sql`
    select 1 as yes
    where not exists (
        select 1 from approval_withdrawal w
        where w.request_id = ${row.request_id} and w.candidate_id = ${candidateId})
      and exists (
        select 1 from approval_decision d
        where d.request_id = ${row.request_id} and d.candidate_id = ${candidateId}
          and d.decision = 'rejected'
          and d.effective_at <= northstar_gate_now()
          and not exists (select 1 from approval_undo u where u.decision_id = d.id))
  `)) as unknown as { rows: { yes: number }[] };
  return {
    found: true,
    status: row.status,
    requestId: rejected.rows.length > 0 ? row.request_id : null,
  };
}

// Whether Paul can prepare this application again now (the Pipeline shows the button only then).
export async function canPrepareAgain(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  if (!UUID.test(applicationId)) return false;
  return (await turnedDown(db, candidateId, applicationId)).requestId !== null;
}

// The idempotency key: one move back per turned-down request, so a double click or a retry
// replays the first move, and the next round's rejection gets its own.
export const requeueKey = (applicationId: string, requestId: string): string =>
  `application:${applicationId}:requeue:${requestId}`;

export async function requeueTurnedDown(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Result<{ replayed: boolean }, RequeueRefusal>> {
  if (!UUID.test(applicationId)) return err({ kind: "NotFound" });
  const state = await turnedDown(db, candidateId, applicationId);
  if (!state.found) return err({ kind: "NotFound" });
  // A repeat of the move answers as done only while the application still waits to be prepared:
  // once it moved on (withdrawn, say), a repeat click must not say it was sent back.
  const waitingToPrepare = state.status === "queued" || state.status === "package_ready";
  if (waitingToPrepare && (await replayOf(db, candidateId, applicationId))) {
    return ok({ replayed: true });
  }
  if (state.requestId === null) return err({ kind: "NotTurnedDown" });
  // No lock is needed between the read above and this move: a rejection past its undo window
  // can't be undone, a closed request can't be decided again, and the move only happens from
  // awaiting_approval under one key per turned-down request, so racing calls move once.
  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: ApplicationId.parse(applicationId),
    from: "awaiting_approval",
    to: "queued",
    // Only Paul's signed-in path calls this: the move is his.
    actor: "user",
    reason: "",
    inputsSummary: "",
    links: [],
    reasonCode: "prepare_again",
    idempotencyKey: requeueKey(applicationId, state.requestId),
  });
  if (moved.ok) return ok({ replayed: moved.value.replayed });
  // Another call moved it first (or the move became illegal): it no longer waits turned down.
  if (moved.error.kind === "StaleStatus" || moved.error.kind === "IllegalTransition") {
    return err({ kind: "NotTurnedDown" });
  }
  throw new Error(`moving an application back to queued was refused: ${moved.error.kind}`);
}

// A repeat after the move: the newest stored package is still the turned-down one until the next
// round files, so its key names the move already made.
async function replayOf(db: Db, candidateId: CandidateId, applicationId: string): Promise<boolean> {
  const result = (await db.execute(sql`
    select 1 as yes from domain_event e
    where e.candidate_id = ${candidateId}
      and e.aggregate = ${`application:${applicationId}`}
      and e.idempotency_key = (
        select ${`application:${applicationId}:requeue:`} || p.request_id::text
        from (
          select request_id, candidate_id, application_id, created_at, id from application_package
          union all
          select request_id, candidate_id, application_id, created_at, id
          from generic_application_package) p
        where p.candidate_id = ${candidateId} and p.application_id = ${applicationId}
        order by p.created_at desc, p.id desc limit 1)
  `)) as unknown as { rows: { yes: number }[] };
  return result.rows.length > 0;
}
