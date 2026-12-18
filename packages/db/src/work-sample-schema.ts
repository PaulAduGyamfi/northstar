import { sql } from "drizzle-orm";
import { check, foreignKey, jsonb, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Self-reported work samples in Grow and their removals (NS-448, ADR-0066; migration 0176).
// Declared here so drizzle-kit describes the tables (NS-503): they match the migration's SQL, and
// each constraint carries the name Postgres gave it there. Links are never fetched.

export const growthWorkSample = pgTable(
  "growth_work_sample",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id").notNull(),
    // The browser's own key, so a repeated save stores one row.
    requestId: uuid("request_id").notNull(),
    sample: jsonb("sample").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "growth_work_sample_candidate_id_fkey",
      columns: [t.candidateId],
      foreignColumns: [candidate.id],
    }),
    unique("growth_work_sample_candidate_id_request_id_key").on(t.candidateId, t.requestId),
    // Lets a removal name a sample of the same candidate.
    unique("growth_work_sample_candidate_id_id_key").on(t.candidateId, t.id),
    check(
      "growth_work_sample_sample_check",
      sql`jsonb_typeof(${t.sample}) = 'object' AND
    ${t.sample} ?& ARRAY['kind','title','contribution','skills','url'] AND
    jsonb_typeof(${t.sample}->'kind') = 'string' AND jsonb_typeof(${t.sample}->'title') = 'string' AND
    jsonb_typeof(${t.sample}->'contribution') = 'string' AND jsonb_typeof(${t.sample}->'skills') = 'array' AND
    ${t.sample}->>'kind' IN ('portfolio','case_study','writing','sample','commit','pull') AND
    length(trim(${t.sample}->>'title')) BETWEEN 1 AND 100 AND
    length(trim(${t.sample}->>'contribution')) BETWEEN 1 AND 300 AND
    jsonb_array_length(${t.sample}->'skills') <= 8 AND
    ((${t.sample}->'url' = 'null'::jsonb AND ${t.sample}->>'kind' NOT IN ('commit','pull')) OR
     (jsonb_typeof(${t.sample}->'url') = 'string' AND length(${t.sample}->>'url') <= 500 AND ${t.sample}->>'url' ~ '^https://[^?#]+$'))`,
    ),
  ],
);

// One immutable removal per sample.
export const growthWorkSampleRemoval = pgTable(
  "growth_work_sample_removal",
  {
    candidateId: uuid("candidate_id").notNull(),
    sampleId: uuid("sample_id").primaryKey(),
  },
  (t) => [
    foreignKey({
      name: "growth_work_sample_removal_candidate_id_sample_id_fkey",
      columns: [t.candidateId, t.sampleId],
      foreignColumns: [growthWorkSample.candidateId, growthWorkSample.id],
    }),
  ],
);
