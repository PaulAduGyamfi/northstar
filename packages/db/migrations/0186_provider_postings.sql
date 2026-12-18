CREATE TABLE "provider_posting_removal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_posting_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_posting_removal_posting_unique" UNIQUE("candidate_id","provider","provider_posting_id","reason"),
	CONSTRAINT "provider_posting_removal_reason_valid" CHECK ("provider_posting_removal"."reason" in ('objection', 'personal_data', 'expired')),
	CONSTRAINT "provider_posting_removal_provider_valid" CHECK ("provider_posting_removal"."provider" in ('fantastic_jobs'))
);
--> statement-breakpoint
ALTER TABLE "job_source" DROP CONSTRAINT "job_source_method_valid";--> statement-breakpoint
ALTER TABLE "job_source" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "job_source" ADD COLUMN "provider_posting_id" text;--> statement-breakpoint
ALTER TABLE "provider_posting_removal" ADD CONSTRAINT "provider_posting_removal_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_posting_removal" ADD CONSTRAINT "provider_posting_removal_job_same_candidate_fk" FOREIGN KEY ("job_id","candidate_id") REFERENCES "public"."job"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_source_provider_posting_unique" ON "job_source" USING btree ("candidate_id","provider","provider_posting_id") WHERE "job_source"."provider_posting_id" is not null;--> statement-breakpoint
ALTER TABLE "job_source" ADD CONSTRAINT "job_source_provider_pair" CHECK (("job_source"."provider" is null) = ("job_source"."provider_posting_id" is null) and ("job_source"."provider" is null) = ("job_source"."method" <> 'provider'));--> statement-breakpoint
ALTER TABLE "job_source" ADD CONSTRAINT "job_source_provider_valid" CHECK ("job_source"."provider" is null or "job_source"."provider" in ('fantastic_jobs'));--> statement-breakpoint
ALTER TABLE "job_source" ADD CONSTRAINT "job_source_provider_posting_shape" CHECK ("job_source"."provider_posting_id" is null or "job_source"."provider_posting_id" ~ '^[A-Za-z0-9._:-]{1,200}$');--> statement-breakpoint
ALTER TABLE "job_source" ADD CONSTRAINT "job_source_method_valid" CHECK ("job_source"."method" in ('ats_api', 'jsonld', 'model', 'text', 'provider'));--> statement-breakpoint
-- NS-515: provider takedowns are history (ADR-0012): no update, delete or truncate.
CREATE TRIGGER provider_posting_removal_no_update_or_delete
  BEFORE UPDATE OR DELETE ON provider_posting_removal
  FOR EACH ROW EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER provider_posting_removal_no_truncate
  BEFORE TRUNCATE ON provider_posting_removal
  FOR EACH STATEMENT EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
-- The app role gets SELECT and INSERT on the new table (migration 0065's rule for *_reject_change).
SELECT northstar_grant_app_role();
