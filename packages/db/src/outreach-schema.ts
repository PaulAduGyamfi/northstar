import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalRequest } from "./approval-schema.js";
import { networkContact } from "./network-schema.js";
import { application, candidate } from "./schema.js";

// The people Paul picks to write to about an application (NS-538, OUT-001, OUT-002, ADR-0085), and
// the notes filed for them. Other people's data: written only through outreach-write.ts, never in
// an event, span or log. Forgetting deletes them for real (ADR-0082, ADR-0085 item 3): the
// migration's triggers refuse TRUNCATE and every UPDATE but the one-way opt-out, never DELETE.
export const outreachTarget = pgTable(
  "outreach_target",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    applicationId: uuid("application_id").notNull(),
    // The person on Paul's imported list, when the target came from it. Replacing the list only
    // unlinks the target (ON DELETE SET NULL), so its opt-out stays; forgetting the person
    // deletes the target explicitly (forgetNetwork). Null for a person Paul named himself.
    contactId: uuid("contact_id").references(() => networkContact.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    // hiring_manager, recruiter, team_engineer or connection (OUT-001).
    role: text("role").notNull(),
    // linkedin, contacts or none: how Paul knows them.
    knownFrom: text("known_from").notNull(),
    email: text("email").notNull(),
    // verified or pattern_guess (ADR-0085 item 2), and where the address came from.
    emailStatus: text("email_status").notNull(),
    emailSource: text("email_source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Set once, never cleared: an opted-out person never gets another draft (ADR-0085 item 5).
    optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
  },
  (t) => [
    // The application must be this candidate's own.
    foreignKey({
      name: "outreach_target_application_same_candidate_fk",
      columns: [t.applicationId, t.candidateId],
      foreignColumns: [application.id, application.candidateId],
    }),
    // The target of the drafts' same-candidate key.
    unique("outreach_target_id_candidate_unique").on(t.id, t.candidateId),
    // One target per address and application.
    unique("outreach_target_application_email_unique").on(t.applicationId, t.email),
    index("outreach_target_candidate_idx").on(t.candidateId, t.applicationId),
    check(
      "outreach_target_role_valid",
      sql`${t.role} in ('hiring_manager', 'recruiter', 'team_engineer', 'connection')`,
    ),
    check(
      "outreach_target_known_from_valid",
      sql`${t.knownFrom} in ('linkedin', 'contacts', 'none')`,
    ),
    check(
      "outreach_target_email_status_valid",
      sql`(${t.emailStatus} = 'pattern_guess' and ${t.emailSource} = 'pattern') or (${t.emailStatus} = 'verified' and ${t.emailSource} in ('paul', 'company_mail'))`,
    ),
    check(
      "outreach_target_email_shape",
      sql`char_length(${t.email}) between 3 and 254 and ${t.email} ~ '^[a-z0-9._%+''-]{1,64}@[a-z0-9-]+([.][a-z0-9-]+)+$'`,
    ),
    check(
      "outreach_target_names",
      sql`char_length(${t.firstName}) <= 200 and char_length(${t.lastName}) <= 200 and (${t.firstName} <> '' or ${t.lastName} <> '') and (${t.firstName} || ${t.lastName}) !~ '[[:cntrl:]]'`,
    ),
  ],
);

export const outreachDraft = pgTable(
  "outreach_draft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    requestId: uuid("request_id").notNull(),
    // Always outreach: with content_sha256 it joins the foreign key, so a row can only sit behind
    // an outreach request that pins this exact content.
    requestKind: text("request_kind").notNull().default("outreach"),
    targetId: uuid("target_id").notNull(),
    toAddress: text("to_address").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    // The story and atom ids the note cites.
    cites: jsonb("cites").$type<string[]>().notNull(),
    // outreachContentSha256 (packages/domain): the hash the Gate request pins.
    contentSha256: text("content_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One draft per Gate request; filing the same note again stores nothing.
    unique("outreach_draft_request_unique").on(t.requestId),
    foreignKey({
      name: "outreach_draft_request_same_candidate_fk",
      columns: [t.requestId, t.candidateId, t.requestKind, t.contentSha256],
      foreignColumns: [
        approvalRequest.id,
        approvalRequest.candidateId,
        approvalRequest.kind,
        approvalRequest.contentSha256,
      ],
    }),
    // Forgetting the target deletes its notes too (ADR-0085 item 3).
    foreignKey({
      name: "outreach_draft_target_same_candidate_fk",
      columns: [t.targetId, t.candidateId],
      foreignColumns: [outreachTarget.id, outreachTarget.candidateId],
    }).onDelete("cascade"),
    index("outreach_draft_candidate_created_idx").on(t.candidateId, t.createdAt),
    check("outreach_draft_request_kind", sql`${t.requestKind} = 'outreach'`),
    check("outreach_draft_sha256_shape", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "outreach_draft_to_shape",
      sql`char_length(${t.toAddress}) between 3 and 254 and ${t.toAddress} ~ '^[a-z0-9._%+''-]{1,64}@[a-z0-9-]+([.][a-z0-9-]+)+$'`,
    ),
    // No line break or other control character in the subject or body: no header injection.
    check(
      "outreach_draft_text_shape",
      sql`char_length(${t.subject}) between 1 and 120 and char_length(${t.body}) between 1 and 2000 and (${t.subject} || ${t.body}) !~ '[[:cntrl:]]'`,
    ),
    check("outreach_draft_cites_shape", sql`jsonb_typeof(${t.cites}) = 'array'`),
  ],
);
