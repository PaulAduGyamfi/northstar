ALTER TABLE "worker_loop_pass" DROP CONSTRAINT "worker_loop_pass_loop_known";--> statement-breakpoint
ALTER TABLE "worker_loop_pass" ADD CONSTRAINT "worker_loop_pass_loop_known" CHECK ("worker_loop_pass"."loop" in ('board_poll', 'job_pipeline', 'decision_relay', 'notify', 'google_inbox', 'google_interviews', 'prep_plan', 'stale_sweep', 'discovery_seed', 'posting_check'));
