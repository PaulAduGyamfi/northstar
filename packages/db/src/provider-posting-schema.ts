import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate, JOB_PROVIDERS, job } from "./schema.js";

// Provider postings taken down (NS-515, the provider terms' §9.8): one row per candidate and
// provider posting, append-only (migration trigger), written only through
// provider-posting-write.ts. A row makes its job read as closed everywhere (readClosedJobIds,
// isJobPostingClosed); nothing is hard-deleted, so application history stays whole.
// `objection`: the provider says stop showing it. `personal_data`: also erase its text.
// `expired`: pruned after the retention window (its text erased too).
export const PROVIDER_REMOVAL_REASONS = ["objection", "personal_data", "expired"] as const;
export type ProviderRemovalReason = (typeof PROVIDER_REMOVAL_REASONS)[number];

const providers = sql.raw(JOB_PROVIDERS.map((p) => `'${p}'`).join(", "));

export const providerPostingRemoval = pgTable(
  "provider_posting_removal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    jobId: uuid("job_id").notNull(),
    provider: text("provider").notNull(),
    providerPostingId: text("provider_posting_id").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One row per posting and reason: a repeated notice stores nothing, while a personal-data
    // notice after an objection still records (and erases).
    unique("provider_posting_removal_posting_unique").on(
      t.candidateId,
      t.provider,
      t.providerPostingId,
      t.reason,
    ),
    check(
      "provider_posting_removal_reason_valid",
      sql`${t.reason} in ('objection', 'personal_data', 'expired')`,
    ),
    check("provider_posting_removal_provider_valid", sql`${t.provider} in (${providers})`),
    foreignKey({
      name: "provider_posting_removal_job_same_candidate_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
  ],
);
