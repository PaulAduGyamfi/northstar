import type { GenericApplicationPackage } from "@northstar/domain";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalRequest } from "./approval-schema.js";
import { candidate } from "./schema.js";

// General form filler packages filed with the Approval Gate (NS-316 slice 5, ADR-0034): one row per
// `application_package` request whose package is generic, holding exactly what Paul approves (the
// first page as read, its map, the resolved values and the later-page values). A table of its own,
// so the deterministic package's readers (the Queue's answers and resume, the handoff pre-fill, the
// submission activity, the pipeline and relay readers) never meet a shape they can't parse: to them
// a generic request has no stored package. Append-only (migration trigger), written only by
// requestGenericPackageApproval in the same transaction as the request. It holds Paul's contact
// details and answers: never in an event, span or log.
export const genericApplicationPackage = pgTable(
  "generic_application_package",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    requestId: uuid("request_id").notNull(),
    // Always application_package: with content_sha256 it joins the foreign key, so a row can only
    // sit behind an application_package request that pins this exact content.
    requestKind: text("request_kind").notNull().default("application_package"),
    applicationId: uuid("application_id").notNull(),
    // genericPackageSha256 (packages/domain): the hash the Gate request pins.
    contentSha256: text("content_sha256").notNull(),
    package: jsonb("package").$type<GenericApplicationPackage>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One package per Gate request; filing the same package again stores nothing.
    unique("generic_application_package_request_unique").on(t.requestId),
    foreignKey({
      name: "generic_application_package_request_same_candidate_fk",
      columns: [t.requestId, t.candidateId, t.requestKind, t.contentSha256],
      foreignColumns: [
        approvalRequest.id,
        approvalRequest.candidateId,
        approvalRequest.kind,
        approvalRequest.contentSha256,
      ],
    }),
    check(
      "generic_application_package_request_kind",
      sql`${t.requestKind} = 'application_package'`,
    ),
    check("generic_application_package_sha256_shape", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "generic_application_package_is_generic",
      sql`jsonb_typeof(${t.package}) = 'object' and ${t.package}->>'ats' = 'generic'`,
    ),
  ],
);
