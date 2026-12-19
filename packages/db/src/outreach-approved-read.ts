import type { CandidateId } from "@northstar/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import type { Db } from "./db.js";

// The outreach notes Paul approved that the Gmail draft writer hasn't written yet (NS-538,
// OUT-005, ADR-0085), for the drafts pass. Read-only, ids only: never an address, name or body.
// readApprovedReplies' rule (approvals past their undo window by the Gate's clock, not undone, the
// request not withdrawn, no draft record for the decision), plus:
// - only Paul's own decision (`decided_by = 'user'`): no rule ever approves outreach;
// - never a note to a person who opted out, on that target or any other with the address
//   (ADR-0085 item 5). Forget deletes the note, so a forgotten person is never listed either.

// At most this many notes a run, newest first.
export const APPROVED_OUTREACH_LIMIT = 50;

export type ApprovedOutreach = { requestId: string; decisionId: string };

type Row = { request_id: string; decision_id: string };

export async function readApprovedOutreach(
  db: Db,
  candidateId: CandidateId,
): Promise<ApprovedOutreach[]> {
  const result = (await db.execute(sql`
    select od.request_id, d.id as decision_id
    from outreach_draft od
    join approval_request r
      on r.id = od.request_id and r.candidate_id = od.candidate_id and r.kind = 'outreach'
    join outreach_target t on t.id = od.target_id and t.candidate_id = od.candidate_id
    join lateral (
      select d.id, d.decision, d.effective_at, d.decided_by
      from approval_decision d
      where d.request_id = r.id and d.candidate_id = r.candidate_id
        and d.effective_at <= northstar_gate_now()
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.effective_at desc
      limit 1
    ) d on true
    where od.candidate_id = ${candidateId}
      and d.decision = 'approved'
      and d.decided_by = 'user'
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = r.id and w.candidate_id = r.candidate_id
      )
      and not exists (
        select 1 from outreach_target o
        where o.candidate_id = od.candidate_id and o.email = od.to_address
          and o.opted_out_at is not null
      )
      and not exists (
        select 1 from reply_draft_record rr
        where rr.decision_id = d.id and rr.candidate_id = od.candidate_id
      )
    order by d.effective_at desc, od.request_id
    limit ${APPROVED_OUTREACH_LIMIT}
  `)) as unknown as { rows: Row[] };
  return result.rows.map((row) => ({ requestId: row.request_id, decisionId: row.decision_id }));
}

// Which of the given requests are the candidate's outreach notes (NS-538): To approve holds their
// Approve until this server showed the note (ADR-0085 item 2). Read-only, ids only.
export async function outreachRequestIds(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const rows = await db
    .select({ id: approvalRequest.id })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "outreach"),
        inArray(approvalRequest.id, [...requestIds]),
      ),
    );
  return rows.map((r) => r.id);
}
