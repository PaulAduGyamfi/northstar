import { type CandidateId, LOOP_SPECS } from "@northstar/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { readClosedJobIds } from "./liveness-write.js";
import { workerLoopPass } from "./loop-pass-schema.js";
import { upcomingApprovals } from "./package-signal-read.js";
import { preparationOrder } from "./pipeline-state-read.js";
import { application } from "./schema.js";

// Only candidates whose status, worker heartbeat, settings and blockers the API checked.
export type PickupCandidates = {
  queued: string[];
  approved: { applicationId: string; requestId: string }[];
};

// The starter starts at most ten *new* runs (MAX_PIPELINE_STARTS_PER_PASS). It can skip
// existing workflows, but only Temporal knows which ones. Never count on a later position.
const PREPARATION_PREVIEW_LIMIT = 10;

async function upcomingPreparations(
  db: Db,
  candidateId: CandidateId,
  lastPass: Date,
  eligible: readonly string[],
) {
  const first = await db
    .select({
      id: application.id,
      jobId: application.jobId,
      status: application.status,
      createdAt: application.createdAt,
    })
    .from(application)
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.status, ["queued", "package_ready"]),
      ),
    )
    .orderBy(...preparationOrder())
    .limit(PREPARATION_PREVIEW_LIMIT);
  // Rank the whole queue first, then check postings only for requested rows in this pass.
  // An older row may already have a run, even if no resume has been saved yet.
  const fresh = first.filter(
    (r) => r.status === "queued" && r.createdAt > lastPass && eligible.includes(r.id),
  );
  const closed = await readClosedJobIds(
    db,
    candidateId,
    fresh.map((r) => r.jobId),
  );
  return new Set(fresh.filter((r) => !closed.has(r.jobId)).map((r) => r.id));
}

// Both workflows sleep after a completed pass. This predicts the next check on the DB's
// clock, never a send time. Missing/failed/overdue passes give no time: extrapolating another
// cycle could make a stalled loop look healthy. A preview never advances the relay cursor.
export async function readApplicationPickups(
  db: Db,
  candidateId: CandidateId,
  eligible: PickupCandidates,
): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (!eligible.queued.length && !eligible.approved.length) return out;
  const passes = await db
    .select({
      loop: workerLoopPass.loop,
      at: workerLoopPass.lastPassAt,
      now: sql<string>`extract(epoch from now()) * 1000`,
    })
    .from(workerLoopPass)
    .where(
      and(
        eq(workerLoopPass.candidateId, candidateId),
        eq(workerLoopPass.outcome, "ran"),
        inArray(workerLoopPass.loop, ["job_pipeline", "decision_relay"]),
      ),
    );
  for (const { loop, at, now } of passes) {
    if (loop !== "decision_relay" && loop !== "job_pipeline") continue;
    const next = new Date(at.getTime() + LOOP_SPECS[loop].everyMinutes * 60_000);
    if (!(at.getTime() <= Number(now) && next.getTime() > Number(now))) continue;
    if (loop === "decision_relay" && eligible.approved.length) {
      const requests = await upcomingApprovals(db, candidateId);
      for (const { applicationId, requestId } of eligible.approved) {
        if (requests.has(requestId)) out.set(applicationId, next);
      }
    }
    if (loop === "job_pipeline" && eligible.queued.length) {
      const upcoming = await upcomingPreparations(db, candidateId, at, eligible.queued);
      for (const id of upcoming) out.set(id, next);
    }
  }
  return out;
}
