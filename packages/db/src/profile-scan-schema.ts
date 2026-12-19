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

// The Profile grade after each scan (NS-556, GRD-004): `gradeProfile` (`packages/domain`) over
// each source's newest scan, stored in the same transaction as the scan that changed it. Numbers
// and a letter only, never a finding's subject. Append-only (migration trigger), written only
// through profile-scan-write.ts.
export const profileGradeSnapshot = pgTable(
  "profile_grade_snapshot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    // The scan whose storing made this grade.
    scanId: uuid("scan_id").notNull(),
    score: integer("score").notNull(),
    letter: text("letter").notNull(),
    // Each part's points (GRADE_WEIGHTS in `packages/domain`: 25, 25, 20, 10, 20).
    discoverability: integer("discoverability").notNull(),
    credibility: integer("credibility").notNull(),
    consistency: integer("consistency").notNull(),
    freshness: integer("freshness").notNull(),
    alignment: integer("alignment").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The scan is the snapshot's own candidate's.
    foreignKey({
      name: "profile_grade_snapshot_scan_same_candidate_fk",
      columns: [t.scanId, t.candidateId],
      foreignColumns: [profileScan.id, profileScan.candidateId],
    }),
    unique("profile_grade_snapshot_scan_unique").on(t.scanId),
    index("profile_grade_snapshot_candidate_idx").on(t.candidateId, t.createdAt),
    check("profile_grade_snapshot_letter_shape", sql`${t.letter} in ('A', 'B', 'C', 'D', 'F')`),
    check(
      "profile_grade_snapshot_parts_shape",
      sql`${t.discoverability} between 0 and 25 and ${t.credibility} between 0 and 25 and ${t.consistency} between 0 and 20 and ${t.freshness} between 0 and 10 and ${t.alignment} between 0 and 20`,
    ),
    // The score is its parts' sum, so it is 0–100 too.
    check(
      "profile_grade_snapshot_score_shape",
      sql`${t.score} = ${t.discoverability} + ${t.credibility} + ${t.consistency} + ${t.freshness} + ${t.alignment}`,
    ),
  ],
);
