import {
  type CandidateId,
  CHECK_REASONS,
  type CheckReason,
  type CheckStopRow,
} from "@northstar/domain";
import { and, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { applySubmission } from "./apply-schema.js";
import type { Db } from "./db.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { inSpan } from "./resilience-event.js";

// The check stops' times (NS-602 slice 2) for `checkTimeSummary` in packages/domain: one
// candidate's handoffs for a person's check opened since a time, with when and how each closed.
// Read-only, derived from what is stored (no table of its own). Each row is a reason code, times
// and an outcome code: never an id, URL, title or company, so nothing personal leaves it.

// A ceiling on stops read at once.
const MAX_ROWS = 2000;

export async function readCheckStopRows(
  db: Db,
  candidateId: CandidateId,
  since: Date,
): Promise<CheckStopRow[]> {
  return inSpan("db.pipeline.check_time", {}, async (span) => {
    const rows = await db
      .select({
        reason: applySubmission.reason,
        openedAt: applyHandoff.createdAt,
        closedAt: applyHandoffDone.doneAt,
        outcome: applyHandoffDone.outcome,
      })
      .from(applyHandoff)
      .innerJoin(
        applySubmission,
        and(
          eq(applySubmission.id, applyHandoff.submissionId),
          eq(applySubmission.candidateId, applyHandoff.candidateId),
        ),
      )
      .leftJoin(applyHandoffDone, eq(applyHandoffDone.handoffId, applyHandoff.id))
      .where(
        and(
          eq(applyHandoff.candidateId, candidateId),
          // Opened in the window, or still open however old, so "waiting now" misses none.
          or(gte(applyHandoff.createdAt, since), isNull(applyHandoffDone.id)),
          inArray(applySubmission.reason, [...CHECK_REASONS]),
        ),
      )
      .orderBy(desc(applyHandoff.createdAt), desc(applyHandoff.id))
      .limit(MAX_ROWS);
    span.setAttribute("northstar.check_time.rows", rows.length);
    return rows.map((r) => ({
      reason: r.reason as CheckReason,
      openedAt: r.openedAt,
      closedAt: r.closedAt,
      outcome: r.outcome,
    }));
  });
}
