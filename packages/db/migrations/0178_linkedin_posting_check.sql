CREATE TABLE "linkedin_posting_check" (
	"candidate_id" uuid NOT NULL,
	"posting_id" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"job_id" uuid,
	"employer_url" text,
	CONSTRAINT "linkedin_check_once" UNIQUE("candidate_id","posting_id"),
	CONSTRAINT "linkedin_check_id" CHECK ("linkedin_posting_check"."posting_id" ~ '^[1-9][0-9]{0,19}$'),
	CONSTRAINT "linkedin_check_destination" CHECK (("linkedin_posting_check"."job_id" is null and "linkedin_posting_check"."employer_url" is null) or
      ("linkedin_posting_check"."job_id" is not null and "linkedin_posting_check"."employer_url" is not null and "linkedin_posting_check"."employer_url" like 'https://_%' and length("linkedin_posting_check"."employer_url") <= 2048))
);
--> statement-breakpoint
ALTER TABLE "linkedin_posting_check" ADD CONSTRAINT "linkedin_posting_check_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_posting_check" ADD CONSTRAINT "linkedin_check_owner_fk" FOREIGN KEY ("job_id","candidate_id") REFERENCES "public"."job"("id","candidate_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
SELECT northstar_grant_app_role();
