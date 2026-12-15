CREATE TABLE "linkedin_alert_lead" (
	"candidate_id" uuid NOT NULL,
	"posting_id" text NOT NULL,
	"title" text NOT NULL,
	"company" text NOT NULL,
	"location" text NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"job_id" uuid,
	CONSTRAINT "linkedin_lead_once" UNIQUE("candidate_id","posting_id")
);
--> statement-breakpoint
CREATE TABLE "linkedin_alert_receipt" (
	"candidate_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"cards" integer NOT NULL,
	CONSTRAINT "linkedin_receipt_once" UNIQUE("candidate_id","digest")
);
--> statement-breakpoint
ALTER TABLE "linkedin_alert_lead" ADD CONSTRAINT "linkedin_alert_lead_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_alert_lead" ADD CONSTRAINT "linkedin_lead_owner_fk" FOREIGN KEY ("job_id","candidate_id") REFERENCES "public"."job"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_alert_receipt" ADD CONSTRAINT "linkedin_alert_receipt_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
SELECT northstar_grant_app_role();
