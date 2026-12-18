import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Profile scans (NS-530 slice 5, PRF-001…005): one row per run and source, and the findings that
// run produced. Fixed codes and short cleaned subjects only (a public repo's name, a keyword or the
// employer a profile names): never page text, a README, a headline or About text. Append-only
// (migration trigger), written only through profile-scan-write.ts.

export const profileScan = pgTable(
  "profile_scan",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    // One of PROFILE_SCAN_SOURCES (`packages/domain`).
    source: text("source").notNull(),
    // `ok` when the scanner read its source, else the reader's refusal code (a robots.txt or
    // terms refusal, a rate limit, an unreadable export): never a message or a URL.
    outcome: text("outcome").notNull(),
    findingCount: integer("finding_count").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The finding's composite foreign key points here, so a finding's scan is its owner's own.
    unique("profile_scan_id_candidate_unique").on(t.id, t.candidateId),
    index("profile_scan_candidate_source_idx").on(t.candidateId, t.source, t.createdAt),
    check(
      "profile_scan_source_shape",
      sql`${t.source} in ('site', 'github', 'linkedin', 'consistency', 'keywords')`,
    ),
    check("profile_scan_outcome_shape", sql`${t.outcome} ~ '^[a-z][a-z_]{0,39}$'`),
    // A scan that didn't read its source has nothing to say about it.
    check(
      "profile_scan_count_shape",
      sql`${t.findingCount} between 0 and 500 and (${t.outcome} = 'ok' or ${t.findingCount} = 0)`,
    ),
  ],
);

export const profileFinding = pgTable(
  "profile_finding",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    scanId: uuid("scan_id").notNull(),
    // A code of the scan's own source; plain code checks which (ProfileFinding, `packages/domain`).
    code: text("code").notNull(),
    // At most 100 characters, cleaned by findingSubject; null when the code says it all.
    subject: text("subject"),
    // Which profile a consistency or keyword finding is about; null for the other sources.
    profile: text("profile"),
    // The finding's place in the scan's answer, so a read gives them back in the scanner's order.
    position: integer("position").notNull(),
  },
  (t) => [
    // The scan is the finding's own candidate's.
    foreignKey({
      name: "profile_finding_scan_same_candidate_fk",
      columns: [t.scanId, t.candidateId],
      foreignColumns: [profileScan.id, profileScan.candidateId],
    }),
    unique("profile_finding_scan_position_unique").on(t.scanId, t.position),
    check("profile_finding_code_shape", sql`${t.code} ~ '^[a-z][a-z_]{0,39}$'`),
    check(
      "profile_finding_subject_shape",
      sql`${t.subject} is null or char_length(${t.subject}) between 1 and 100`,
    ),
    check(
      "profile_finding_profile_shape",
      sql`${t.profile} is null or ${t.profile} in ('resume', 'linkedin', 'site', 'github')`,
    ),
    check("profile_finding_position_shape", sql`${t.position} between 0 and 499`),
  ],
);
