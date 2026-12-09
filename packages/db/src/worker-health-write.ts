import { type CandidateId, WORKER_READINESS, type WorkerReadiness } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { workerHeartbeat } from "./worker-health-schema.js";

// The worker's heartbeats (NS-225 slice 3): the one write path and its reader. Times come from
// the database's clock, so a worker running on a skewed clock can't look alive or dead.

export const WORKER_QUEUES = ["pipeline", "apply-browser"] as const;
export type WorkerQueue = (typeof WORKER_QUEUES)[number];

// One beat for one pool: creates its row, or moves its last-seen time to now.
export async function recordWorkerHeartbeat(
  db: Db,
  candidateId: CandidateId,
  beat: {
    queue: WorkerQueue;
    enabled: boolean;
    startedAt: Date;
    // Why the browser pool can't fully run (NS-360 slice 2); null or absent when nothing is wrong.
    readiness?: WorkerReadiness | null;
  },
): Promise<void> {
  const readiness = beat.readiness ?? null;
  await db
    .insert(workerHeartbeat)
    .values({
      candidateId,
      queue: beat.queue,
      enabled: beat.enabled,
      startedAt: beat.startedAt,
      lastSeenAt: sql`now()`,
      readiness,
    })
    .onConflictDoUpdate({
      target: [workerHeartbeat.candidateId, workerHeartbeat.queue],
      set: {
        enabled: beat.enabled,
        startedAt: beat.startedAt,
        lastSeenAt: sql`now()`,
        readiness,
      },
    });
}

// Each pool's last beat, as whole seconds before the database's now (for systemHealth).
export async function readWorkerHeartbeats(
  db: Db,
  candidateId: CandidateId,
): Promise<
  {
    queue: string;
    enabled: boolean;
    secondsSinceSeen: number;
    readiness: WorkerReadiness | null;
  }[]
> {
  const rows = await db
    .select({
      queue: workerHeartbeat.queue,
      enabled: workerHeartbeat.enabled,
      readiness: workerHeartbeat.readiness,
      seconds: sql<string>`floor(extract(epoch from now() - ${workerHeartbeat.lastSeenAt}))`,
    })
    .from(workerHeartbeat)
    .where(eq(workerHeartbeat.candidateId, candidateId))
    .orderBy(workerHeartbeat.queue);
  // A clock that moved back reads as just seen, never as negative.
  return rows.map((r) => ({
    queue: r.queue,
    enabled: r.enabled,
    secondsSinceSeen: Math.max(0, Number(r.seconds)),
    // The CHECK lists the codes; anything else (an older code) reads as nothing to report.
    readiness: isReadiness(r.readiness) ? r.readiness : null,
  }));
}

function isReadiness(code: string | null): code is WorkerReadiness {
  return code !== null && (WORKER_READINESS as readonly string[]).includes(code);
}
