import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { readSetupFacts, type SetupEnvText } from "./setup-read.js";

// "Approved, waiting to send" (NS-384 slice 2, #805): how many applications Paul approved that
// can't go out now, and why. Read-only. A count and a fixed code only: never an id or a name.

// Why nothing can be sent now, first match wins: Paul paused sending (`auto_apply`), sending is
// turned off (`apply_browser`), or it's on but the browser pool isn't ready.
export type WaitingWhy = "paused" | "sending_off" | "browser";

export type WaitingToSend = { count: number; why: WaitingWhy | null };

// Approved applications not yet sent: still `awaiting_approval`, whose newest stored package
// (either table) has a live approval past its undo window by the Gate's clock, no live other
// decision and no withdrawal. The open rounds' rule (readPipelineWork) without its time window.
export async function countApprovedWaiting(db: Db, candidateId: CandidateId): Promise<number> {
  // The same cast as pipeline-state-read.ts: both drivers hand back `{ rows }`.
  const result = (await db.execute(sql`
    with stored as (
      select application_id, request_id, candidate_id, created_at, id
      from application_package where candidate_id = ${candidateId}
      union all
      select application_id, request_id, candidate_id, created_at, id
      from generic_application_package where candidate_id = ${candidateId}
    ),
    newest as (
      select distinct on (p.application_id) p.application_id, p.request_id, p.candidate_id
      from stored p
      join application a on a.id = p.application_id and a.candidate_id = p.candidate_id
      where a.status = 'awaiting_approval'
      order by p.application_id, p.created_at desc, p.id desc
    ),
    live as (
      select d.request_id, d.decision, d.effective_at
      from approval_decision d
      where d.candidate_id = ${candidateId}
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
    )
    select count(*)::int as n
    from newest n
    where not exists (
        select 1 from approval_withdrawal w
        where w.request_id = n.request_id and w.candidate_id = n.candidate_id)
      and not exists (
        select 1 from live l where l.request_id = n.request_id and l.decision <> 'approved')
      and exists (
        select 1 from live l
        where l.request_id = n.request_id
          and l.decision = 'approved'
          and l.effective_at <= northstar_gate_now())
  `)) as unknown as { rows: { n: number }[] };
  return Number(result.rows[0]?.n ?? 0);
}

// The count only while something stops sending; while sending can run, rounds go out on their
// own (pacing aside) or, when their run already ended, wait in Needs your attention with a
// letter, so there is nothing to show here and the count is 0.
export async function readWaitingToSend(
  db: Db,
  candidateId: CandidateId,
  envText: SetupEnvText = {},
): Promise<WaitingToSend> {
  const facts = await readSetupFacts(db, candidateId, envText);
  const why: WaitingWhy | null = !facts.sendingUnpaused
    ? "paused"
    : !facts.sending
      ? "sending_off"
      : !facts.browserReady
        ? "browser"
        : null;
  if (why === null) return { count: 0, why: null };
  const count = await countApprovedWaiting(db, candidateId);
  return count === 0 ? { count: 0, why: null } : { count, why };
}
