import type { CardChoices, CardView } from "@northstar/domain";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import { candidate } from "./schema.js";

// The Career DNA share card's Publish Gateway tables (NS-525, ADR-0081 items 2, 3, 8 and 9).
// Written only through career-dna-publish-write.ts; the public read is apps/api's public-card.ts.
// A stored view is packages/domain's allow-listed `CardView`: never contact details, resume or
// story text, applications, ids or the name.

// One row per `career_dna_publish` Gate request: exactly the view Paul previews and approves.
// Append-only (migration trigger).
export const careerDnaPublishRequest = pgTable(
  "career_dna_publish_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    requestId: uuid("request_id").notNull(),
    // Always career_dna_publish: with content_sha256 it joins the foreign key, so a row can only
    // sit behind a request of this kind that pins this exact view.
    requestKind: text("request_kind").notNull().default("career_dna_publish"),
    // The pinned report version the view was built from. An insert trigger (migration 0189), not a
    // foreign key, keeps it the candidate's own at that version: a foreign key would change the
    // report table's TRUNCATE refusal, as for job_duplicate_dismissal.
    reportId: uuid("report_id").notNull(),
    reportVersion: integer("report_version").notNull(),
    choices: jsonb("choices").$type<CardChoices>().notNull(),
    view: jsonb("view").$type<CardView>().notNull(),
    // cardViewSha256 (packages/domain): the hash the Gate request pins.
    contentSha256: text("content_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("career_dna_publish_request_unique").on(t.requestId),
    unique("career_dna_publish_request_hash_unique").on(t.requestId, t.contentSha256),
    foreignKey({
      name: "career_dna_publish_request_same_candidate_fk",
      columns: [t.requestId, t.candidateId, t.requestKind, t.contentSha256],
      foreignColumns: [
        approvalRequest.id,
        approvalRequest.candidateId,
        approvalRequest.kind,
        approvalRequest.contentSha256,
      ],
    }),
    check("career_dna_publish_request_kind", sql`${t.requestKind} = 'career_dna_publish'`),
    check("career_dna_publish_request_sha256_shape", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check("career_dna_publish_request_version_positive", sql`${t.reportVersion} >= 1`),
    check(
      "career_dna_publish_request_json_shape",
      sql`jsonb_typeof(${t.view}) = 'object' and jsonb_typeof(${t.choices}) = 'object'`,
    ),
  ],
);

// A published link (ADR-0081 items 3, 6 and 9): the approved view, frozen, served at `/p/<token>`
// only while live. Only the token's SHA-256 is kept. Revoking sets `revoked_at` once; a trigger
// refuses any other change, a delete, and an insert that no live approval of this view backs.
export const careerDnaLink = pgTable(
  "career_dna_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    decisionId: uuid("decision_id").notNull(),
    requestId: uuid("request_id").notNull(),
    tokenSha256: text("token_sha256").notNull(),
    reportVersion: integer("report_version").notNull(),
    choices: jsonb("choices").$type<CardChoices>().notNull(),
    view: jsonb("view").$type<CardView>().notNull(),
    contentSha256: text("content_sha256").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // by_you, replaced (published again) or feature_off (share_card turned off).
    revokeReason: text("revoke_reason"),
  },
  (t) => [
    unique("career_dna_link_id_candidate_unique").on(t.id, t.candidateId),
    unique("career_dna_link_token_unique").on(t.tokenSha256),
    // One link per approval.
    unique("career_dna_link_decision_unique").on(t.decisionId),
    // At most one live link per candidate.
    uniqueIndex("career_dna_link_one_live").on(t.candidateId).where(sql`${t.revokedAt} is null`),
    foreignKey({
      name: "career_dna_link_decision_same_candidate_fk",
      columns: [t.decisionId, t.candidateId],
      foreignColumns: [approvalDecision.id, approvalDecision.candidateId],
    }),
    // The link's view hash is the one its request pinned.
    foreignKey({
      name: "career_dna_link_request_hash_fk",
      columns: [t.requestId, t.contentSha256],
      foreignColumns: [careerDnaPublishRequest.requestId, careerDnaPublishRequest.contentSha256],
    }),
    check("career_dna_link_token_shape", sql`${t.tokenSha256} ~ '^[0-9a-f]{64}$'`),
    check("career_dna_link_sha256_shape", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check("career_dna_link_version_positive", sql`${t.reportVersion} >= 1`),
    check(
      "career_dna_link_revoke_pair",
      sql`(${t.revokedAt} is null) = (${t.revokeReason} is null)`,
    ),
    check(
      "career_dna_link_revoke_reason_valid",
      sql`${t.revokeReason} is null or ${t.revokeReason} in ('by_you', 'replaced', 'feature_off')`,
    ),
  ],
);

// The view counter (ADR-0081 item 8): one row per link, updated in place like worker_heartbeat.
// Nothing about a visitor: no address, agent, referrer, cookie or time of a single view.
export const careerDnaLinkViews = pgTable(
  "career_dna_link_views",
  {
    linkId: uuid("link_id").primaryKey(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    views: bigint("views", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    foreignKey({
      name: "career_dna_link_views_link_same_candidate_fk",
      columns: [t.linkId, t.candidateId],
      foreignColumns: [careerDnaLink.id, careerDnaLink.candidateId],
    }),
    check("career_dna_link_views_nonnegative", sql`${t.views} >= 0`),
  ],
);
