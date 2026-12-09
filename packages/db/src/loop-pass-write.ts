import {
  type CandidateId,
  LOOP_OUTCOMES,
  type LoopOutcome,
  type WorkerLoop,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { workerLoopPass } from "./loop-pass-schema.js";

// Each background loop's last pass (NS-351 slice 3): the one write path and its reader. Times come
// from the database's clock, so the page never compares two clocks.

// One pass of one loop: creates its row, or replaces its outcome and time.
export async function recordLoopPass(
  db: Db,
  candidateId: CandidateId,
  loop: WorkerLoop,
  outcome: LoopOutcome,
): Promise<void> {
  await db
    .insert(workerLoopPass)
    .values({ candidateId, loop, outcome, lastPassAt: sql`now()` })
    .onConflictDoUpdate({
      target: [workerLoopPass.candidateId, workerLoopPass.loop],
      set: { outcome, lastPassAt: sql`now()` },
    });
}

// Each loop's last pass, its age in whole minutes before the database's now.
export async function readLoopPasses(
  db: Db,
  candidateId: CandidateId,
): Promise<{ loop: string; outcome: LoopOutcome; minutesAgo: number }[]> {
  const rows = await db
    .select({
      loop: workerLoopPass.loop,
      outcome: workerLoopPass.outcome,
      minutes: sql<string>`floor(extract(epoch from now() - ${workerLoopPass.lastPassAt}) / 60)`,
    })
    .from(workerLoopPass)
    .where(eq(workerLoopPass.candidateId, candidateId))
    .orderBy(workerLoopPass.loop);
  const out: { loop: string; outcome: LoopOutcome; minutesAgo: number }[] = [];
  for (const r of rows) {
    // The CHECK lists the outcomes; anything else is left out, never guessed.
    if (!(LOOP_OUTCOMES as readonly string[]).includes(r.outcome)) continue;
    // A clock that moved back reads as just now, never as negative.
    out.push({
      loop: r.loop,
      outcome: r.outcome as LoopOutcome,
      minutesAgo: Math.max(0, Number(r.minutes)),
    });
  }
  return out;
}
