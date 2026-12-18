import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Each background loop's last pass (NS-351 slice 3), for Status's "What runs in the background":
// one row per candidate and loop, overwritten on every pass. State, not history, like
// worker_heartbeat: no trigger. Written only through loop-pass-write.ts. A loop's code, an outcome
// code and a time only.
export const workerLoopPass = pgTable(
  "worker_loop_pass",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    loop: text("loop").notNull(),
    outcome: text("outcome").notNull(),
    // The database's clock when the pass ended.
    lastPassAt: timestamp("last_pass_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("worker_loop_pass_one_per_loop").on(t.candidateId, t.loop),
    // WORKER_LOOPS in packages/domain (a test holds them equal); a new loop needs a migration.
    check(
      "worker_loop_pass_loop_known",
      sql`${t.loop} in ('board_poll', 'job_pipeline', 'decision_relay', 'notify', 'google_inbox', 'google_interviews', 'prep_plan', 'stale_sweep', 'discovery_seed', 'posting_check', 'gmail_drafts', 'prep_writes', 'provider_poll')`,
    ),
    // LOOP_OUTCOMES in packages/domain.
    check("worker_loop_pass_outcome_known", sql`${t.outcome} in ('ran', 'off', 'failed')`),
  ],
);
