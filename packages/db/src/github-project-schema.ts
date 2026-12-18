import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Public GitHub stats for a Grow project, one append-only row per change (NS-448, ADR-0065;
// migration 0175). Declared here so drizzle-kit describes the table (NS-503): it matches the
// migration's SQL, and each constraint carries the name Postgres gave it there.

export const githubProjectSnapshot = pgTable(
  "github_project_snapshot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    position: bigserial("position", { mode: "bigint" })
      .notNull()
      .unique("github_project_snapshot_position_key"),
    candidateId: uuid("candidate_id").notNull(),
    repositoryUrl: text("repository_url").notNull(),
    contentSha256: text("content_sha256").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "github_project_snapshot_candidate_id_fkey",
      columns: [t.candidateId],
      foreignColumns: [candidate.id],
    }),
    check(
      "github_project_snapshot_repository_url_check",
      sql`${t.repositoryUrl} ~ '^https://github[.]com/[a-z0-9-]+/[a-z0-9_.-]+$'`,
    ),
    check(
      "github_project_snapshot_content_sha256_check",
      sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check("github_project_snapshot_snapshot_check", sql`jsonb_typeof(${t.snapshot}) = 'object'`),
    // The newest snapshot per repository is read first.
    index("github_snapshot_latest").on(
      t.candidateId,
      t.repositoryUrl,
      t.position.desc().nullsFirst(),
    ),
  ],
);
