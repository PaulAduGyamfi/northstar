CREATE TABLE "growth_course" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"course_slug" text NOT NULL,
	"course_url" text NOT NULL,
	"title" text NOT NULL,
	"track_key" text NOT NULL,
	"completed_lectures" integer DEFAULT 0 NOT NULL,
	"total_lectures" integer DEFAULT 0 NOT NULL,
	"watched_minutes" integer,
	"total_minutes" integer,
	"percent" integer DEFAULT 0 NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_course_slug_unique" UNIQUE("candidate_id","provider","course_slug"),
	CONSTRAINT "growth_course_id_candidate_unique" UNIQUE("id","candidate_id"),
	CONSTRAINT "growth_course_provider_valid" CHECK ("growth_course"."provider" in ('udemy')),
	CONSTRAINT "growth_course_slug_format" CHECK ("growth_course"."course_slug" ~ '^[a-z0-9][a-z0-9-]{0,140}$'),
	CONSTRAINT "growth_course_url_format" CHECK ("growth_course"."course_url" ~ '^https://(www\.)?udemy\.com/course/'),
	CONSTRAINT "growth_course_title_shape" CHECK (length(trim("growth_course"."title")) between 1 and 200 and "growth_course"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "growth_course_track_key_format" CHECK ("growth_course"."track_key" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
	CONSTRAINT "growth_course_lectures_valid" CHECK ("growth_course"."completed_lectures" >= 0 and "growth_course"."total_lectures" >= 0 and "growth_course"."completed_lectures" <= "growth_course"."total_lectures"),
	CONSTRAINT "growth_course_minutes_valid" CHECK (("growth_course"."watched_minutes" is null or "growth_course"."watched_minutes" >= 0) and ("growth_course"."total_minutes" is null or "growth_course"."total_minutes" >= 0)),
	CONSTRAINT "growth_course_percent_range" CHECK ("growth_course"."percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "growth_course_section" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"completed_lectures" integer DEFAULT 0 NOT NULL,
	"total_lectures" integer DEFAULT 0 NOT NULL,
	"duration_minutes" integer,
	"completed_at" timestamp with time zone,
	"skills_extracted_at" timestamp with time zone,
	CONSTRAINT "growth_course_section_position_unique" UNIQUE("course_id","position"),
	CONSTRAINT "growth_course_section_position_range" CHECK ("growth_course_section"."position" between 0 and 99),
	CONSTRAINT "growth_course_section_title_shape" CHECK (length(trim("growth_course_section"."title")) between 1 and 200 and "growth_course_section"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "growth_course_section_lectures_valid" CHECK ("growth_course_section"."completed_lectures" >= 0 and "growth_course_section"."total_lectures" >= 0 and "growth_course_section"."completed_lectures" <= "growth_course_section"."total_lectures"),
	CONSTRAINT "growth_course_section_duration_valid" CHECK ("growth_course_section"."duration_minutes" is null or "growth_course_section"."duration_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "growth_learned_skill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"section_title" text NOT NULL,
	"name" text NOT NULL,
	"lower_name" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "growth_learned_skill_candidate_lower_unique" UNIQUE("candidate_id","lower_name"),
	CONSTRAINT "growth_learned_skill_section_shape" CHECK (length(trim("growth_learned_skill"."section_title")) between 1 and 200 and "growth_learned_skill"."section_title" !~ '[[:cntrl:]]'),
	CONSTRAINT "growth_learned_skill_name_shape" CHECK (length(trim("growth_learned_skill"."name")) between 2 and 60 and "growth_learned_skill"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "growth_learned_skill_lower_matches" CHECK ("growth_learned_skill"."lower_name" = lower("growth_learned_skill"."name")),
	CONSTRAINT "growth_learned_skill_source_valid" CHECK ("growth_learned_skill"."source" in ('rules', 'rules_model')),
	CONSTRAINT "growth_learned_skill_status_valid" CHECK ("growth_learned_skill"."status" in ('pending', 'added', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "growth_course" ADD CONSTRAINT "growth_course_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "growth_course_section" ADD CONSTRAINT "growth_course_section_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "growth_course_section" ADD CONSTRAINT "growth_course_section_course_same_candidate_fk" FOREIGN KEY ("course_id","candidate_id") REFERENCES "public"."growth_course"("id","candidate_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "growth_learned_skill" ADD CONSTRAINT "growth_learned_skill_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "growth_learned_skill" ADD CONSTRAINT "growth_learned_skill_course_same_candidate_fk" FOREIGN KEY ("course_id","candidate_id") REFERENCES "public"."growth_course"("id","candidate_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT northstar_grant_app_role();
