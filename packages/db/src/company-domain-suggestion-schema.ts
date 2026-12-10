import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate, company } from "./schema.js";

// Suggested company mail domains (NS-404, #313's decision): Northstar offers one, Paul answers.
// A `suggested` row is a domain Gmail authenticated on mail linked to one of the company's
// applications; a `dismissed` row is Paul's No (to a mail or a site suggestion), so it never comes
// back. His Yes is a company_domain row of his own, never one here. A domain sits only in this
// table, never in an event or span. Append-only (migration trigger), written only through
// company-domain-suggest.ts.
export const companyDomainSuggestion = pgTable(
  "company_domain_suggestion",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Orders rows even when two land in the same instant.
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    companyId: uuid("company_id").notNull(),
    // The same shape as company_domain's.
    domain: text("domain").notNull(),
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("company_domain_suggestion_position_unique").on(t.position),
    // One suggestion and one No per company and domain, ever.
    unique("company_domain_suggestion_once").on(t.candidateId, t.companyId, t.domain, t.kind),
    foreignKey({
      name: "company_domain_suggestion_company_same_candidate_fk",
      columns: [t.companyId, t.candidateId],
      foreignColumns: [company.id, company.candidateId],
    }),
    check(
      "company_domain_suggestion_domain_shape",
      sql`length(${t.domain}) BETWEEN 3 AND 253 AND ${t.domain} ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'`,
    ),
    check("company_domain_suggestion_kind_valid", sql`${t.kind} in ('suggested', 'dismissed')`),
  ],
);
