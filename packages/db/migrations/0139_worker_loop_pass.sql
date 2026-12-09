CREATE TABLE "worker_loop_pass" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"loop" text NOT NULL,
	"outcome" text NOT NULL,
	"last_pass_at" timestamp with time zone NOT NULL,
	CONSTRAINT "worker_loop_pass_one_per_loop" UNIQUE("candidate_id","loop"),
	CONSTRAINT "worker_loop_pass_loop_known" CHECK ("worker_loop_pass"."loop" in ('board_poll', 'job_pipeline', 'decision_relay', 'notify', 'google_inbox', 'google_interviews', 'prep_plan', 'stale_sweep')),
	CONSTRAINT "worker_loop_pass_outcome_known" CHECK ("worker_loop_pass"."outcome" in ('ran', 'off', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "worker_loop_pass" ADD CONSTRAINT "worker_loop_pass_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Each loop's last pass is state, not history (NS-351 slice 3): one row per candidate and loop,
-- overwritten every pass, like worker_heartbeat, so no append-only trigger. Grants the app role by
-- the NS-212 rule (migration 0065): SELECT, INSERT, UPDATE and DELETE on a table no trigger guards.
SELECT northstar_grant_app_role();
