ALTER TABLE "feature_setting" DROP CONSTRAINT "feature_setting_key_known";--> statement-breakpoint
ALTER TABLE "worker_loop_pass" DROP CONSTRAINT "worker_loop_pass_loop_known";--> statement-breakpoint
ALTER TABLE "feature_setting" ADD CONSTRAINT "feature_setting_key_known" CHECK ("feature_setting"."key" IN ('job_pipeline', 'queue_daily_cap', 'apply_browser', 'answer_drafts',
        'recruiter_extract', 'recruiter_replies', 'follow_up_nudges', 'job_embeddings',
        'duplicate_threshold', 'board_poll', 'discovery_seed'));--> statement-breakpoint
ALTER TABLE "worker_loop_pass" ADD CONSTRAINT "worker_loop_pass_loop_known" CHECK ("worker_loop_pass"."loop" in ('board_poll', 'job_pipeline', 'decision_relay', 'notify', 'google_inbox', 'google_interviews', 'prep_plan', 'stale_sweep', 'discovery_seed'));
