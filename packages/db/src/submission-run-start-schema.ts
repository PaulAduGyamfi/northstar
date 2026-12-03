import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { application, candidate } from "./schema.js";

// The job pipeline starter's record of the package rounds whose submission run it started, or
// found already started (NS-286): one row per round, ever. An approved round that left the
// starter's open window with no row here never had a run, and becomes a dead letter
// (readMissedRounds). Ids, a hash and a time only. Append-only (migration trigger), written only
// through submission-run-start-write.ts.
export const submissionRunStart = pgTable(
  "submission_run_start",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    applicationId: uuid("application_id").notNull(),
    // The round's stored package (application_package.content_sha256), which names its run.
    packageSha256: text("package_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The application is the candidate's own.
    foreignKey({
      name: "submission_run_start_application_same_candidate_fk",
      columns: [t.applicationId, t.candidateId],
      foreignColumns: [application.id, application.candidateId],
    }),
    // Safe to repeat (RES-006): a round is recorded once, however many passes see it.
    unique("submission_run_start_round_unique").on(t.candidateId, t.applicationId, t.packageSha256),
    check("submission_run_start_sha_shape", sql`${t.packageSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);
