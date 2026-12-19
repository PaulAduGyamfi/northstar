import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// The profile footprint checklist (NS-555, VIS-001/002): one row per change of one site's status
// and link, the newest per candidate and site current. Append-only (migration trigger), written
// only through footprint-write.ts. The link is the candidate's own profile address: it stays in
// this table, never in an event, span or log. The site list equals the domain's
// FOOTPRINT_SITE_KEYS (footprint-write.test.ts reads the migration).
export const profileFootprint = pgTable(
  "profile_footprint",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Orders changes even when two land in the same instant.
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    site: text("site").notNull(),
    status: text("status").notNull(),
    link: text("link"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("profile_footprint_candidate_site_idx").on(t.candidateId, t.site, t.position),
    check(
      "profile_footprint_site_valid",
      sql`${t.site} IN ('linkedin', 'github', 'personal_site', 'wellfound', 'welcome_to_the_jungle', 'built_in', 'dice', 'indeed', 'work_at_a_startup', 'glassdoor', 'stack_overflow', 'levels_fyi', 'credly', 'blog', 'social', 'link_page')`,
    ),
    check("profile_footprint_status_valid", sql`${t.status} IN ('missing', 'exists', 'optimized')`),
    // A link exactly when the profile exists: https, at most 500 characters, no control
    // characters or spaces. The host rule is footprintLinkProblem's (packages/domain).
    check(
      "profile_footprint_link_shape",
      sql`(${t.status} = 'missing' AND ${t.link} IS NULL) OR (${t.status} <> 'missing' AND ${t.link} IS NOT NULL AND char_length(${t.link}) BETWEEN 9 AND 500 AND ${t.link} LIKE 'https://%' AND ${t.link} !~ '[[:cntrl:][:space:]]')`,
    ),
  ],
);
