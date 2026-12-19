import type { CandidateId, LatencyRow } from "@northstar/domain";
import { and, eq, gte } from "drizzle-orm";
import { applySubmission } from "./apply-schema.js";
import type { Db } from "./db.js";
import { inSpan } from "./resilience-event.js";

// How long each submission took (NS-547, OBV-004): one candidate's apply ledger rows since a day,
// for `latencySummary` in packages/domain. Read-only. Only these five columns: a code, a status, a
// reason code and two times from the database clock. Never an id, requisition, URL or value, so
// nothing personal leaves it (a source test holds the list).
export async function readSubmissionDurations(
  db: Db,
  candidateId: CandidateId,
  since: Date,
): Promise<LatencyRow[]> {
  return inSpan("db.apply.latency_read", {}, async (span) => {
    const rows = await db
      .select({
        ats: applySubmission.ats,
        status: applySubmission.status,
        reason: applySubmission.reason,
        startedAt: applySubmission.startedAt,
        finishedAt: applySubmission.finishedAt,
      })
      .from(applySubmission)
      .where(
        and(eq(applySubmission.candidateId, candidateId), gte(applySubmission.startedAt, since)),
      );
    span.setAttribute("northstar.apply.latency_rows", rows.length);
    return rows;
  });
}
