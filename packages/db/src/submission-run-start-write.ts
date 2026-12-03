import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { OPEN_ROUND_APPROVED_HOURS } from "./pipeline-state-read.js";
import { submissionRunStart } from "./submission-run-start-schema.js";

// Which package rounds had a submission run (NS-286, #475). The job pipeline's starter starts an
// approved round's run only while its approval is under OPEN_ROUND_APPROVED_HOURS old. A round
// the starter never reached in that window (the worker was down, say) would otherwise drop out of
// sight, so the starter records each round it started or found already started, and reads back
// the approved rounds that left the window with no record, for a dead letter each.

export type Round = { applicationId: string; packageSha256: string };

// How far back a missed round is still looked for: older ones were lettered on earlier passes
// (or predate the record), and the read stays bounded.
export const MISSED_ROUND_DAYS = 7;
// At most this many a pass; the rest are read on the next pass.
export const MISSED_ROUND_LIMIT = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

// Records that a round's submission run exists, once: a repeat stores nothing. The database checks
// the application is the candidate's own and the hash's shape.
export async function recordRoundStart(
  db: Db,
  candidateId: CandidateId,
  round: Round,
): Promise<void> {
  if (!UUID.test(round.applicationId) || !SHA256.test(round.packageSha256)) {
    throw new Error("recordRoundStart: invalid round");
  }
  await db
    .insert(submissionRunStart)
    .values({
      candidateId,
      applicationId: round.applicationId,
      packageSha256: round.packageSha256,
    })
    .onConflictDoNothing({
      target: [
        submissionRunStart.candidateId,
        submissionRunStart.applicationId,
        submissionRunStart.packageSha256,
      ],
    });
}

// Approved rounds no run was recorded for, past the open window, read-only, ids and hashes only:
// - the application is still awaiting_approval, and the round is its newest stored package (across
//   both package tables, NS-316; a general filler's round is not the starter's and is left out);
// - its request isn't withdrawn and has no live rejection;
// - a live approval (not undone) took effect, by the Gate's clock, more than
//   OPEN_ROUND_APPROVED_HOURS and less than MISSED_ROUND_DAYS ago;
// - no submission_run_start row names it, and no letter was written for it yet.
export async function readMissedRounds(db: Db, candidateId: CandidateId): Promise<Round[]> {
  // The same cast as pipeline-state-read.ts: both drivers hand back `{ rows }`.
  const result = (await db.execute(sql`
    with stored as (
      select application_id, content_sha256, request_id, candidate_id, created_at, id,
             false as generic
      from application_package where candidate_id = ${candidateId}
      union all
      select application_id, content_sha256, request_id, candidate_id, created_at, id,
             true as generic
      from generic_application_package where candidate_id = ${candidateId}
    ),
    newest as (
      select distinct on (p.application_id) p.application_id, p.content_sha256, p.request_id,
             p.candidate_id, p.generic
      from stored p
      join application a on a.id = p.application_id and a.candidate_id = p.candidate_id
      where a.status = 'awaiting_approval'
      order by p.application_id, p.created_at desc, p.id desc
    ),
    live as (
      select d.request_id, d.candidate_id, d.decision, d.effective_at
      from approval_decision d
      where d.candidate_id = ${candidateId}
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
    )
    select n.application_id, n.content_sha256
    from newest n
    where not n.generic
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = n.request_id and w.candidate_id = n.candidate_id)
      and not exists (
        select 1 from live l
        where l.request_id = n.request_id and l.decision <> 'approved')
      and exists (
        select 1 from live l
        where l.request_id = n.request_id
          and l.decision = 'approved'
          and l.effective_at <= northstar_gate_now()
            - make_interval(hours => ${OPEN_ROUND_APPROVED_HOURS})
          and l.effective_at > northstar_gate_now()
            - make_interval(days => ${MISSED_ROUND_DAYS}))
      and not exists (
        select 1 from submission_run_start s
        where s.candidate_id = n.candidate_id
          and s.application_id = n.application_id
          and s.package_sha256 = n.content_sha256)
      -- Already lettered (the worker's key, missedRoundLetter): never read again, so letters
      -- Paul hasn't resolved can't fill the limit and hide a newer missed round.
      and not exists (
        select 1 from dead_letter dl
        where dl.candidate_id = n.candidate_id
          and dl.idempotency_key
            = 'pipeline.round:' || n.application_id::text || ':' || n.content_sha256)
    order by n.application_id
    limit ${MISSED_ROUND_LIMIT}
  `)) as unknown as { rows: { application_id: string; content_sha256: string }[] };
  return result.rows.map((r) => ({
    applicationId: r.application_id,
    packageSha256: r.content_sha256,
  }));
}
