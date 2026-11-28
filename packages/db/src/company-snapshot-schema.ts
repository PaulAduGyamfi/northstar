import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate, company } from "./schema.js";

// A stored snapshot line: its text and what it cites (a saved job by id, or the company site's page
// by URL). The same shape as `SnapshotLine` in packages/domain, limited to the sources a snapshot
// may cite.
export type StoredSnapshotLine = {
  text: string;
  cites: { source: "job" | "site"; id: string }[];
};

// Company snapshots (NS-283 slice 2, CAL-005): the Research Service's cache. One row per change per
// company, the highest version current. A row holds the snapshot's lines with their cites (quoted
// posting and site sentences, open job titles, fixed stack terms), never a whole page; when the
// company's site was read, its page URL and the SHA-256 of the text the quotes were checked against.
// Append-only (migration trigger), written only through company-snapshot-write.ts, which runs
// checkSnapshot against the stored jobs before it stores anything.
export const companySnapshot = pgTable(
  "company_snapshot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    companyId: uuid("company_id").notNull(),
    // 1, 2, … per company; the highest is the current snapshot.
    version: integer("version").notNull(),
    about: jsonb("about").$type<StoredSnapshotLine[]>().notNull(),
    roles: jsonb("roles").$type<StoredSnapshotLine[]>().notNull(),
    stack: jsonb("stack").$type<StoredSnapshotLine[]>().notNull(),
    // The site page this version's about lines quote, if any: its URL and the SHA-256 of its
    // visible text as read when this version was stored. A later read whose text changed but whose
    // quoted lines didn't stores no new version, so this hash is of the first read, not the latest.
    siteUrl: text("site_url"),
    siteTextSha256: text("site_text_sha256"),
    // SHA-256 of the canonical lines and site fields: the same snapshot saved again stores nothing.
    contentSha256: text("content_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("company_snapshot_version_once").on(t.candidateId, t.companyId, t.version),
    // The company must be this candidate's own.
    foreignKey({
      name: "company_snapshot_company_same_candidate_fk",
      columns: [t.companyId, t.candidateId],
      foreignColumns: [company.id, company.candidateId],
    }),
    check("company_snapshot_version_positive", sql`${t.version} >= 1`),
    check("company_snapshot_sha256_shape", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "company_snapshot_site_shape",
      // A site URL comes with its text's hash, and is an https URL of bounded length. NULL-safe:
      // each side says `is null` or `is not null` itself, since a CHECK that is NULL passes.
      sql`(${t.siteUrl} is null and ${t.siteTextSha256} is null) or (${t.siteUrl} is not null and ${t.siteTextSha256} is not null and ${t.siteUrl} ~ '^https://[^[:space:]]+$' and char_length(${t.siteUrl}) <= 300 and ${t.siteTextSha256} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      "company_snapshot_lines_shape",
      // Each section a JSON array no longer than its maximum (MAX_ABOUT_LINES, MAX_ROLE_LINES,
      // MAX_STACK_LINES in packages/domain).
      sql`jsonb_typeof(${t.about}) = 'array' and jsonb_array_length(${t.about}) <= 2 and jsonb_typeof(${t.roles}) = 'array' and jsonb_array_length(${t.roles}) <= 10 and jsonb_typeof(${t.stack}) = 'array' and jsonb_array_length(${t.stack}) <= 15`,
    ),
  ],
);
