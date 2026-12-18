CREATE TABLE "profile_finding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"scan_id" uuid NOT NULL,
	"code" text NOT NULL,
	"subject" text,
	"profile" text,
	"position" integer NOT NULL,
	CONSTRAINT "profile_finding_scan_position_unique" UNIQUE("scan_id","position"),
	CONSTRAINT "profile_finding_code_shape" CHECK ("profile_finding"."code" ~ '^[a-z][a-z_]{0,39}$'),
	CONSTRAINT "profile_finding_subject_shape" CHECK ("profile_finding"."subject" is null or char_length("profile_finding"."subject") between 1 and 100),
	CONSTRAINT "profile_finding_profile_shape" CHECK ("profile_finding"."profile" is null or "profile_finding"."profile" in ('resume', 'linkedin', 'site', 'github')),
	CONSTRAINT "profile_finding_position_shape" CHECK ("profile_finding"."position" between 0 and 499)
);
--> statement-breakpoint
CREATE TABLE "profile_scan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"source" text NOT NULL,
	"outcome" text NOT NULL,
	"finding_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_scan_id_candidate_unique" UNIQUE("id","candidate_id"),
	CONSTRAINT "profile_scan_source_shape" CHECK ("profile_scan"."source" in ('site', 'github', 'linkedin', 'consistency', 'keywords')),
	CONSTRAINT "profile_scan_outcome_shape" CHECK ("profile_scan"."outcome" ~ '^[a-z][a-z_]{0,39}$'),
	CONSTRAINT "profile_scan_count_shape" CHECK ("profile_scan"."finding_count" between 0 and 500 and ("profile_scan"."outcome" = 'ok' or "profile_scan"."finding_count" = 0))
);
--> statement-breakpoint
ALTER TABLE "profile_finding" ADD CONSTRAINT "profile_finding_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_finding" ADD CONSTRAINT "profile_finding_scan_same_candidate_fk" FOREIGN KEY ("scan_id","candidate_id") REFERENCES "public"."profile_scan"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_scan" ADD CONSTRAINT "profile_scan_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_scan_candidate_source_idx" ON "profile_scan" USING btree ("candidate_id","source","created_at");
