import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalRequest } from "./approval-schema.js";
import { application, candidate } from "./schema.js";

// Paul's confirmed input for one application's form field (NS-446, ADR-0064; migration 0173).
// Declared here so drizzle-kit describes the table (NS-503): it matches the migration's SQL, and
// each constraint carries the name Postgres gave it there, since that SQL named none.
// The text is Paul's own answer: never in events, spans or logs.

export const applicationAnswer = pgTable(
  "application_answer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    position: bigserial("position", { mode: "bigint" })
      .notNull()
      .unique("application_answer_position_key"),
    candidateId: uuid("candidate_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    fieldName: text("field_name").notNull(),
    canonicalId: text("canonical_id").notNull(),
    question: text("question").notNull(),
    answerText: text("answer_text").notNull(),
    // The waiting answer request this input replaced, kept for provenance only.
    sourceRequestId: uuid("source_request_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "application_answer_candidate_id_fkey",
      columns: [t.candidateId],
      foreignColumns: [candidate.id],
    }),
    // The application and the replaced request are the candidate's own.
    foreignKey({
      name: "application_answer_application_id_candidate_id_fkey",
      columns: [t.applicationId, t.candidateId],
      foreignColumns: [application.id, application.candidateId],
    }),
    foreignKey({
      name: "application_answer_source_request_id_candidate_id_fkey",
      columns: [t.sourceRequestId, t.candidateId],
      foreignColumns: [approvalRequest.id, approvalRequest.candidateId],
    }),
    check(
      "application_answer_field_name_check",
      sql`char_length(${t.fieldName}) BETWEEN 1 AND 200`,
    ),
    check("application_answer_canonical_id_check", sql`${t.canonicalId} ~ '^field-[0-9a-f]{16}$'`),
    check("application_answer_question_check", sql`char_length(${t.question}) BETWEEN 1 AND 1000`),
    check(
      "application_answer_answer_text_check",
      sql`char_length(${t.answerText}) BETWEEN 1 AND 5000`,
    ),
    // The newest answer per field is read first.
    index("application_answer_lookup").on(
      t.candidateId,
      t.applicationId,
      t.fieldName,
      t.position.desc().nullsFirst(),
    ),
  ],
);
