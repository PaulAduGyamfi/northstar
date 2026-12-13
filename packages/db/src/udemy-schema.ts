import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Synced Udemy courses, their section completion, and skills unlocked from completed sections
// (GRW-001, GRW-002, GRW-005, GRW-009; migration 0165). Course titles, section titles, URLs and
// skill names are Paul's learning data: never in events, spans or logs.

const candidateRef = () =>
  uuid("candidate_id")
    .notNull()
    .references(() => candidate.id);

export const growthCourse = pgTable(
  "growth_course",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: candidateRef(),
    provider: text("provider").notNull(),
    courseSlug: text("course_slug").notNull(),
    courseUrl: text("course_url").notNull(),
    title: text("title").notNull(),
    trackKey: text("track_key").notNull(),
    completedLectures: integer("completed_lectures").notNull().default(0),
    totalLectures: integer("total_lectures").notNull().default(0),
    watchedMinutes: integer("watched_minutes"),
    totalMinutes: integer("total_minutes"),
    percent: integer("percent").notNull().default(0),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("growth_course_slug_unique").on(t.candidateId, t.provider, t.courseSlug),
    unique("growth_course_id_candidate_unique").on(t.id, t.candidateId),
    check("growth_course_provider_valid", sql`${t.provider} in ('udemy')`),
    check("growth_course_slug_format", sql`${t.courseSlug} ~ '^[a-z0-9][a-z0-9-]{0,140}$'`),
    check(
      "growth_course_url_format",
      sql`${t.courseUrl} ~ '^https://(www\\.)?udemy\\.com/course/'`,
    ),
    check(
      "growth_course_title_shape",
      sql`length(trim(${t.title})) between 1 and 200 and ${t.title} !~ '[[:cntrl:]]'`,
    ),
    check("growth_course_track_key_format", sql`${t.trackKey} ~ '^[a-z0-9][a-z0-9-]{0,39}$'`),
    check(
      "growth_course_lectures_valid",
      sql`${t.completedLectures} >= 0 and ${t.totalLectures} >= 0 and ${t.completedLectures} <= ${t.totalLectures}`,
    ),
    check(
      "growth_course_minutes_valid",
      sql`(${t.watchedMinutes} is null or ${t.watchedMinutes} >= 0) and (${t.totalMinutes} is null or ${t.totalMinutes} >= 0)`,
    ),
    check("growth_course_percent_range", sql`${t.percent} between 0 and 100`),
  ],
);

export const growthCourseSection = pgTable(
  "growth_course_section",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: candidateRef(),
    courseId: uuid("course_id").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    completedLectures: integer("completed_lectures").notNull().default(0),
    totalLectures: integer("total_lectures").notNull().default(0),
    durationMinutes: integer("duration_minutes"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    skillsExtractedAt: timestamp("skills_extracted_at", { withTimezone: true }),
  },
  (t) => [
    unique("growth_course_section_position_unique").on(t.courseId, t.position),
    foreignKey({
      name: "growth_course_section_course_same_candidate_fk",
      columns: [t.courseId, t.candidateId],
      foreignColumns: [growthCourse.id, growthCourse.candidateId],
    }).onDelete("cascade"),
    check("growth_course_section_position_range", sql`${t.position} between 0 and 99`),
    check(
      "growth_course_section_title_shape",
      sql`length(trim(${t.title})) between 1 and 200 and ${t.title} !~ '[[:cntrl:]]'`,
    ),
    check(
      "growth_course_section_lectures_valid",
      sql`${t.completedLectures} >= 0 and ${t.totalLectures} >= 0 and ${t.completedLectures} <= ${t.totalLectures}`,
    ),
    check(
      "growth_course_section_duration_valid",
      sql`${t.durationMinutes} is null or ${t.durationMinutes} >= 0`,
    ),
  ],
);

export const growthLearnedSkill = pgTable(
  "growth_learned_skill",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: candidateRef(),
    courseId: uuid("course_id").notNull(),
    sectionTitle: text("section_title").notNull(),
    name: text("name").notNull(),
    lowerName: text("lower_name").notNull(),
    source: text("source").notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    unique("growth_learned_skill_candidate_lower_unique").on(t.candidateId, t.lowerName),
    foreignKey({
      name: "growth_learned_skill_course_same_candidate_fk",
      columns: [t.courseId, t.candidateId],
      foreignColumns: [growthCourse.id, growthCourse.candidateId],
    }).onDelete("cascade"),
    check(
      "growth_learned_skill_section_shape",
      sql`length(trim(${t.sectionTitle})) between 1 and 200 and ${t.sectionTitle} !~ '[[:cntrl:]]'`,
    ),
    check(
      "growth_learned_skill_name_shape",
      sql`length(trim(${t.name})) between 2 and 60 and ${t.name} !~ '[[:cntrl:]]'`,
    ),
    check("growth_learned_skill_lower_matches", sql`${t.lowerName} = lower(${t.name})`),
    check("growth_learned_skill_source_valid", sql`${t.source} in ('rules', 'rules_model')`),
    check(
      "growth_learned_skill_status_valid",
      sql`${t.status} in ('pending', 'added', 'dismissed')`,
    ),
  ],
);
