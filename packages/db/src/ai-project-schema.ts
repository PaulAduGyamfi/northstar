import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Tracked Claude Artifacts and AI project links in Grow (GRW-001, GRW-005; migration 0167).
// Project URLs, titles and notes are Paul's personal work: never in events, spans or logs.

export const growthAiProject = pgTable(
  "growth_ai_project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    provider: text("provider").notNull(),
    projectUrl: text("project_url").notNull(),
    title: text("title").notNull(),
    trackKey: text("track_key").notNull(),
    status: text("status").notNull().default("active"),
    percent: integer("percent").notNull().default(0),
    completedItems: integer("completed_items"),
    totalItems: integer("total_items"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("growth_ai_project_url_unique").on(t.candidateId, t.projectUrl),
    check(
      "growth_ai_project_provider_valid",
      sql`${t.provider} in ('claude', 'chatgpt', 'gemini', 'v0', 'bolt', 'lovable', 'replit', 'github', 'other')`,
    ),
    check(
      "growth_ai_project_url_format",
      sql`${t.projectUrl} ~ '^https://' and length(${t.projectUrl}) <= 500 and ${t.projectUrl} !~ '[[:cntrl:]]'`,
    ),
    check(
      "growth_ai_project_title_shape",
      sql`length(trim(${t.title})) between 1 and 120 and ${t.title} !~ '[[:cntrl:]]'`,
    ),
    check("growth_ai_project_track_key_format", sql`${t.trackKey} ~ '^[a-z0-9][a-z0-9-]{0,39}$'`),
    check("growth_ai_project_status_valid", sql`${t.status} in ('active', 'paused', 'done')`),
    check("growth_ai_project_percent_range", sql`${t.percent} between 0 and 100`),
    check(
      "growth_ai_project_items_valid",
      sql`(${t.completedItems} is null and ${t.totalItems} is null) or (${t.completedItems} is not null and ${t.totalItems} is not null and ${t.completedItems} >= 0 and ${t.totalItems} >= 1 and ${t.completedItems} <= ${t.totalItems})`,
    ),
    check(
      "growth_ai_project_notes_shape",
      sql`${t.notes} is null or (length(trim(${t.notes})) between 1 and 300 and ${t.notes} !~ '[[:cntrl:]]')`,
    ),
  ],
);

// Durable user intent: late browser snapshots cannot recreate a removed project.
export const growthAiProjectRemoval = pgTable(
  "growth_ai_project_removal",
  {
    candidateId: uuid("candidate_id").notNull(),
    projectUrl: text("project_url").notNull(),
  },
  // Migration 0167 named no constraint, so these carry the names Postgres gave them (NS-503).
  (t) => [
    primaryKey({ name: "growth_ai_project_removal_pkey", columns: [t.candidateId, t.projectUrl] }),
    foreignKey({
      name: "growth_ai_project_removal_candidate_id_fkey",
      columns: [t.candidateId],
      foreignColumns: [candidate.id],
    }),
  ],
);
