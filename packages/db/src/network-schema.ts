import { sql } from "drizzle-orm";
import {
  check,
  date,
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

// The people Paul knows (NS-531, OUT-003, ADR-0082): his own LinkedIn or contacts export, one
// current list per kind. Other people's data, so it is kept to what a warm-path match needs and
// really deleted when Paul forgets someone (the migration's trigger refuses UPDATE and TRUNCATE,
// never DELETE). Written only through network-write.ts; never in an event, span or log.
export const networkImport = pgTable(
  "network_import",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    // `linkedin` (Connections.csv) or `contacts` (a Google or Outlook export).
    kind: text("kind").notNull(),
    // The file's SHA-256: the same file again changes nothing.
    sha256: text("sha256").notNull(),
    // Rows left out because there was nothing to match them by.
    skipped: integer("skipped").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One current list per kind; a new file replaces it.
    unique("network_import_kind_unique").on(t.candidateId, t.kind),
    // The target of the contacts' same-candidate key.
    unique("network_import_id_candidate_unique").on(t.id, t.candidateId),
    check("network_import_kind_valid", sql`${t.kind} in ('linkedin', 'contacts')`),
    check("network_import_sha256_shape", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("network_import_skipped_valid", sql`${t.skipped} >= 0`),
  ],
);

export const networkContact = pgTable(
  "network_contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    importId: uuid("import_id").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    // As the export wrote it, for showing; `company_key` is what matching uses.
    company: text("company"),
    companyKey: text("company_key"),
    title: text("title"),
    // LinkedIn only.
    connectedOn: date("connected_on"),
    // A work email's domain only, never the address.
    emailDomain: text("email_domain"),
  },
  (t) => [
    // The list must be this candidate's own; forgetting the list forgets its people.
    foreignKey({
      name: "network_contact_import_same_candidate_fk",
      columns: [t.importId, t.candidateId],
      foreignColumns: [networkImport.id, networkImport.candidateId],
    }).onDelete("cascade"),
    index("network_contact_company_key_idx").on(t.candidateId, t.companyKey),
    index("network_contact_email_domain_idx").on(t.candidateId, t.emailDomain),
    check(
      "network_contact_has_match",
      sql`${t.companyKey} IS NOT NULL OR ${t.emailDomain} IS NOT NULL`,
    ),
    check(
      "network_contact_lengths",
      sql`length(${t.firstName}) <= 200 AND length(${t.lastName}) <= 200 AND coalesce(length(${t.company}), 0) <= 200 AND coalesce(length(${t.title}), 0) <= 200`,
    ),
    check("network_contact_named", sql`${t.firstName} <> '' OR ${t.lastName} <> ''`),
    check(
      "network_contact_email_domain_shape",
      sql`${t.emailDomain} IS NULL OR (length(${t.emailDomain}) BETWEEN 3 AND 253 AND ${t.emailDomain} ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')`,
    ),
  ],
);
