import type {
  CandidateId,
  PrepBlockReason,
  PrepMissingReason,
  WarmUpMissingReason,
} from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import type { PrepBlockKind } from "./interview-prep-write.js";
import {
  interviewDetection,
  interviewPrepBlock,
  interviewPrepProposal,
} from "./interview-schema.js";
import { readPrepPlan } from "./prep-plan-write.js";

// The prep plans Paul approved that the Calendar writer hasn't written yet (NS-241 slice 5), for
// `funnel prep`. Read-only, ids only: never a block, time or zone.
//
// Only approvals that have taken effect by the Gate's own clock (northstar_gate_now()), not undone
// and not withdrawn: inside the undo window Paul can still take the approval back, and the writer
// would only be refused (`UndoWindowOpen`). A decision with a write record is done; one with only
// a claim is listed again, so the ledger's lease decides whether a rerun may continue it.

// At most this many plans a run, newest first.
export const APPROVED_PREP_LIMIT = 50;

export type ApprovedPrepPlan = { requestId: string; decisionId: string };

type Row = { request_id: string; decision_id: string };

export async function readApprovedPrepPlans(
  db: Db,
  candidateId: CandidateId,
): Promise<ApprovedPrepPlan[]> {
  const result = (await db.execute(sql`
    select p.request_id, d.id as decision_id
    from prep_plan_request p
    join approval_request r
      on r.id = p.request_id and r.candidate_id = p.candidate_id and r.kind = 'prep_plan'
    -- The newest live decision that has taken effect: not undone, past its undo window.
    join lateral (
      select d.id, d.decision, d.effective_at
      from approval_decision d
      where d.request_id = r.id and d.candidate_id = r.candidate_id
        and d.effective_at <= northstar_gate_now()
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.effective_at desc
      limit 1
    ) d on true
    where p.candidate_id = ${candidateId}
      and d.decision = 'approved'
      -- A withdrawn request is closed (db.md): never written.
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = r.id and w.candidate_id = r.candidate_id
      )
      -- Already written: one record per decision.
      and not exists (
        select 1 from prep_write_record pw
        where pw.decision_id = d.id and pw.candidate_id = p.candidate_id
      )
    order by d.effective_at desc, p.request_id
    limit ${APPROVED_PREP_LIMIT}
  `)) as unknown as { rows: Row[] };
  return result.rows.map((row) => ({ requestId: row.request_id, decisionId: row.decision_id }));
}

// What Paul sees of a prep plan in the Queue before he approves it (NS-241 slice 6): the
// interview it was filed for and each block's kind and times, plus whether the interview moved
// since (a newer version of its detection). Read-only; never the calendar event id, a title, an
// address, the calendar id or the plan's hash. Null for a request that isn't the candidate's
// `prep_plan`.
// Since NS-412 also why each prep block landed where it did and why anything couldn't be placed:
// codes only, null on a plan stored before migration 0156. They are read beside the plan, never
// through it: the plan's blocks are what its hash covers, and the hash stays as filed.
export type PrepPlanView = {
  interview: { start: Date; end: Date };
  blocks: { kind: PrepBlockKind; start: Date; end: Date; reason: PrepBlockReason | null }[];
  missingReason: PrepMissingReason | null;
  warmUpMissingReason: WarmUpMissingReason | null;
  rescheduled: boolean;
};

export async function readPrepPlanView(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<PrepPlanView | null> {
  const plan = await readPrepPlan(db, candidateId, requestId);
  if (plan === null) return null;
  const [interview] = await db
    .select({ start: interviewDetection.startsAt, end: interviewDetection.endsAt })
    .from(interviewDetection)
    .where(
      and(
        eq(interviewDetection.id, plan.filedFor.detectionId),
        eq(interviewDetection.candidateId, candidateId),
      ),
    );
  if (!interview) return null;
  const reasons = await reasonsOf(db, candidateId, plan.proposalId);
  return {
    interview: { start: interview.start, end: interview.end },
    // In time order, whatever order they were stored in.
    blocks: [...plan.blocks]
      .sort((a, b) => a.start.getTime() - b.start.getTime())
      .map((b) => ({
        kind: b.kind,
        start: b.start,
        end: b.end,
        // A block starts once per proposal (a unique constraint), so its start finds its reason.
        reason: b.kind === "prep" ? (reasons.blocks.get(b.start.getTime()) ?? null) : null,
      })),
    missingReason: reasons.missingReason,
    warmUpMissingReason: reasons.warmUpMissingReason,
    // No current version, or a newer one: the writer would withdraw this plan. The writer also
    // withdraws when the current version isn't confirmed; that can't differ here, since a plan is
    // proposed only for a confirmed detection and a decision never changes.
    rescheduled: plan.current === null || plan.current.version !== plan.filedFor.version,
  };
}

// The stored reason codes of one of the candidate's proposals (NS-412), read-only.
async function reasonsOf(
  db: Db,
  candidateId: CandidateId,
  proposalId: string,
): Promise<{
  blocks: Map<number, PrepBlockReason>;
  missingReason: PrepMissingReason | null;
  warmUpMissingReason: WarmUpMissingReason | null;
}> {
  const [proposal] = await db
    .select({
      missingReason: interviewPrepProposal.missingReason,
      warmUpMissingReason: interviewPrepProposal.warmUpMissingReason,
    })
    .from(interviewPrepProposal)
    .where(
      and(
        eq(interviewPrepProposal.id, proposalId),
        eq(interviewPrepProposal.candidateId, candidateId),
      ),
    );
  const rows = await db
    .select({ start: interviewPrepBlock.startsAt, reason: interviewPrepBlock.reason })
    .from(interviewPrepBlock)
    .where(
      and(
        eq(interviewPrepBlock.proposalId, proposalId),
        eq(interviewPrepBlock.candidateId, candidateId),
      ),
    );
  const blocks = new Map<number, PrepBlockReason>();
  for (const row of rows) {
    // The table's CHECK keeps a stored reason to the planner's codes.
    if (row.reason !== null) blocks.set(row.start.getTime(), row.reason as PrepBlockReason);
  }
  return {
    blocks,
    missingReason: (proposal?.missingReason ?? null) as PrepMissingReason | null,
    warmUpMissingReason: (proposal?.warmUpMissingReason ?? null) as WarmUpMissingReason | null,
  };
}
