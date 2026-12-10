import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";

// Starting a submission round again after Paul's "Try again" (NS-385, #806). A submission run that
// ended without sending (it gave up waiting, every attempt failed, or sending couldn't start)
// leaves its approved application at awaiting_approval with one `apply.submission` letter, and
// its workflow id refuses a second run for the round. Paul's Try again on that letter is read
// here, and the starter starts the round once more under a new id. No table of its own: one
// domain event per letter, keyed by the letter, records the restart, so a letter is redriven once.

export const SUBMISSION_REDRIVEN = "apply.submission_redriven";
// At most this many a pass; the rest are read on the next pass.
export const REDRIVE_LIMIT = 10;
// A Try again counts for this long only: an old press is never acted on later, behind Paul's back.
export const REDRIVE_WITHIN_HOURS = 24;
// Before this, Status said Try again restarted nothing ("can't be restarted from here yet"), so a
// press from then is not Paul asking to send. Only presses after it count: it is set after this
// change merges, so every press it counts saw the new words.
export const REDRIVE_FROM = new Date("2026-12-10T05:00:00Z");

const keyOf = (deadLetterId: string) => `${SUBMISSION_REDRIVEN}:${deadLetterId}`;

// The letters a restart can help: the run ended without sending and without a refusal (a run no
// browser pool started, whether sending was off or no browser was ready, included). A refused
// package or a Gate ending would end the same way again.
const REDRIVABLE = sql`(dl.reason_code like 'gave\\_up\\_%'
  or dl.reason_code in ('activity_failed', 'not_started_sending_off', 'not_started_no_browser'))`;

export type RedriveRound = {
  deadLetterId: string;
  applicationId: string;
  packageSha256: string;
  // The approval the new run is signalled with; the Apply Gateway verifies it again.
  decisionId: string;
};

// Retried, redrivable submission letters not yet redriven, with their round, read-only, oldest
// first, at most REDRIVE_LIMIT:
// - Paul's own resolution of the letter is "retry" (one resolution per letter), pressed after
//   REDRIVE_FROM and within REDRIVE_WITHIN_HOURS;
// - it is the application's newest submission letter, written after the approval took effect, so
//   it came from a run of this round: an older letter's Try again never sends a later round, which
//   Paul may have chosen to apply for himself;
// - its application is still awaiting_approval;
// - the round is the application's newest stored package (across both package tables);
// - the request isn't withdrawn, has no live rejection, and has a live approval past its undo
//   window by the Gate's clock (the newest such decision is given).
export async function readRedriveRounds(
  db: Db,
  candidateId: CandidateId,
  // Only presses after this count (tests pass their own; the product always uses REDRIVE_FROM).
  from: Date = REDRIVE_FROM,
): Promise<RedriveRound[]> {
  // The same cast as submission-run-start-write.ts: both drivers hand back `{ rows }`.
  const result = (await db.execute(sql`
    with stored as (
      select application_id, content_sha256, request_id, candidate_id, created_at, id
      from application_package where candidate_id = ${candidateId}
      union all
      select application_id, content_sha256, request_id, candidate_id, created_at, id
      from generic_application_package where candidate_id = ${candidateId}
    ),
    newest as (
      select distinct on (p.application_id) p.application_id, p.content_sha256, p.request_id,
             p.candidate_id
      from stored p
      join application a on a.id = p.application_id and a.candidate_id = p.candidate_id
      where a.status = 'awaiting_approval'
      order by p.application_id, p.created_at desc, p.id desc
    ),
    live as (
      select d.id, d.request_id, d.decision, d.effective_at
      from approval_decision d
      where d.candidate_id = ${candidateId}
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
    )
    select dl.id as dead_letter_id, n.application_id, n.content_sha256, ok.id as decision_id
    from dead_letter dl
    join dead_letter_resolution r on r.dead_letter_id = dl.id
      and r.action = 'retry'
      and r.actor = 'user'
      and r.resolved_at >= ${from.toISOString()}::timestamptz
      and r.resolved_at > now() - make_interval(hours => ${REDRIVE_WITHIN_HOURS})
    join newest n on dl.subject = 'application:' || n.application_id::text
    join lateral (
      select l.id from live l
      where l.request_id = n.request_id
        and l.decision = 'approved'
        and l.effective_at <= northstar_gate_now()
      order by l.effective_at desc, l.id desc
      limit 1
    ) ok on true
    where dl.candidate_id = ${candidateId}
      and dl.kind = 'apply.submission'
      and ${REDRIVABLE}
      and dl.dead_at >= (select l.effective_at from live l where l.id = ok.id)
      and not exists (
        select 1 from dead_letter later
        where later.candidate_id = dl.candidate_id
          and later.kind = 'apply.submission'
          and later.subject = dl.subject
          and (later.dead_at, later.id) > (dl.dead_at, dl.id))
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = n.request_id and w.candidate_id = n.candidate_id)
      and not exists (
        select 1 from live l where l.request_id = n.request_id and l.decision <> 'approved')
      and not exists (
        select 1 from domain_event e
        where e.candidate_id = dl.candidate_id
          and e.idempotency_key = ${`${SUBMISSION_REDRIVEN}:`} || dl.id::text)
    order by dl.dead_at, dl.id
    limit ${REDRIVE_LIMIT}
  `)) as unknown as {
    rows: {
      dead_letter_id: string;
      application_id: string;
      content_sha256: string;
      decision_id: string;
    }[];
  };
  return result.rows.map((r) => ({
    deadLetterId: r.dead_letter_id,
    applicationId: r.application_id,
    packageSha256: r.content_sha256,
    decisionId: r.decision_id,
  }));
}

// Records that a letter's round was started again, once: a repeat stores nothing. Ids only; its
// feed line is a fixed sentence on the application.
export async function recordRedrive(
  db: Db,
  input: { candidateId: CandidateId; round: RedriveRound; now?: Date },
): Promise<"recorded" | "exists"> {
  const [row] = await db
    .insert(domainEvent)
    .values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate: `application:${input.round.applicationId}`,
      type: SUBMISSION_REDRIVEN,
      actor: "system",
      reason: "Northstar is trying to send the application again, as you asked",
      inputsSummary: "",
      payload: {
        applicationId: input.round.applicationId,
        deadLetterId: input.round.deadLetterId,
      },
      links: [],
      traceId: null,
      idempotencyKey: keyOf(input.round.deadLetterId),
      occurredAt: input.now ?? new Date(),
    })
    .onConflictDoNothing({ target: [domainEvent.candidateId, domainEvent.idempotencyKey] })
    .returning({ id: domainEvent.id });
  return row ? "recorded" : "exists";
}
