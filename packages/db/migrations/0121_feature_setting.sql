CREATE TABLE "feature_setting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "feature_setting_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"candidate_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_setting_position_unique" UNIQUE("position"),
	CONSTRAINT "feature_setting_key_known" CHECK ("feature_setting"."key" IN ('job_pipeline', 'queue_daily_cap', 'apply_browser', 'answer_drafts',
        'recruiter_extract', 'recruiter_replies', 'follow_up_nudges', 'job_embeddings',
        'duplicate_threshold')),
	CONSTRAINT "feature_setting_value_shape" CHECK ("feature_setting"."value" IS NULL OR "feature_setting"."value" ~ '^(on|off|[0-9]{1,2}|0\.[0-9]{2})$')
);
--> statement-breakpoint
ALTER TABLE "feature_setting" ADD CONSTRAINT "feature_setting_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feature_setting_candidate_key_idx" ON "feature_setting" USING btree ("candidate_id","key","position");
