import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// The applications a rule approved that Paul can still stop (NS-416, ADR-0050's undo on
// Activity): `application_package` decisions by `policy`, still inside their undo window by the
// Gate's own clock (northstar_gate_now()), not undone, the request not withdrawn. Read-only: ids,
// the rule's name and when the window ends, never a package or a value. Undoing one goes through
// the Gate's own `undoDecision`, which checks all of this again.

// At most this many at once: a rule sends at most 25 a day, so more means something is wrong.
export const UNDOABLE_LIMIT = 50;

export type UndoableAutoApproval = {
  requestId: string;
  decisionId: string;
  ruleName: string;
  effectiveAt: Date;
};

type Row = {
  request_id: string;
  decision_id: string;
  rule_name: string;
  effective_at: Date | string;
};

export async function readUndoableAutoApprovals(
  db: Db,
  candidateId: CandidateId,
): Promise<UndoableAutoApproval[]> {
  const result = (await db.execute(sql`
    select d.request_id, d.id as decision_id, d.rule_name, d.effective_at
    from approval_decision d
    join approval_request r
      on r.id = d.request_id and r.candidate_id = d.candidate_id
      and r.kind = 'application_package'
    where d.candidate_id = ${candidateId}
      and d.decided_by = 'policy'
      and d.decision = 'approved'
      -- Still inside its undo window: once it takes effect it can't be taken back.
      and d.effective_at > northstar_gate_now()
      and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      -- A withdrawn request is closed (db.md).
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = r.id and w.candidate_id = r.candidate_id
      )
    order by d.effective_at, d.id
    limit ${UNDOABLE_LIMIT}
  `)) as unknown as { rows: Row[] };
  return result.rows.map((row) => ({
    requestId: row.request_id,
    decisionId: row.decision_id,
    ruleName: row.rule_name,
    effectiveAt: new Date(row.effective_at),
  }));
}
