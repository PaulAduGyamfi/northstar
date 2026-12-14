CREATE TABLE "job_channel" (
	"candidate_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"expires_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_channel_once" UNIQUE("candidate_id","job_id","channel"),
	CONSTRAINT "job_channel_valid" CHECK ("job_channel"."channel" in ('direct','feed'))
);
--> statement-breakpoint
ALTER TABLE "job_channel" ADD CONSTRAINT "job_channel_same_candidate_fk" FOREIGN KEY ("job_id","candidate_id") REFERENCES "public"."job"("id","candidate_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
SELECT northstar_grant_app_role();
