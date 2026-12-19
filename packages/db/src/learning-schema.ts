import { sql } from "drizzle-orm";
import { bigint, check, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

export const learningHistoryTable = pgTable(
  "growth_evidence_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    sourceKind: text("source_kind").notNull(),
    externalId: text("external_id").notNull(),
    body: jsonb("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("growth_evidence_latest").on(t.candidateId, t.sourceKind, t.externalId, t.position),
    check(
      "growth_evidence_shape",
      sql`(
 jsonb_typeof(${t.body})='object' AND
 ${t.body}->>'candidateId'=${t.candidateId}::text AND
 ${t.body}->>'sourceKind'=${t.sourceKind} AND
 ${t.body}->>'externalId'=${t.externalId} AND
 length(${t.externalId}) between 1 and 160 AND
 length(${t.sourceKind}) between 1 and 40 AND
 ${t.body}->>'contentHash' ~ '^[a-f0-9]{64}$' AND
 ${t.body}->>'evidenceTier' IN ('learning','coursework','applied_project','production','verified_credential') AND
 jsonb_typeof(${t.body}->'skills')='array' AND
 jsonb_typeof(${t.body}->'confirmedSkills')='array' AND
 ${t.body}->'skills' @> (${t.body}->'confirmedSkills') AND
 ${t.body}->>'confirmationState' IN ('pending','confirmed','rejected') AND
 ((${t.body}->>'confirmationState'='confirmed')=(jsonb_array_length(${t.body}->'confirmedSkills')>0))
 ) IS TRUE`,
    ),
  ],
);
