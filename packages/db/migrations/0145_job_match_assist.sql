ALTER TABLE "feature_setting" DROP CONSTRAINT "feature_setting_key_known";--> statement-breakpoint
ALTER TABLE "feature_setting" ADD CONSTRAINT "feature_setting_key_known" CHECK ("feature_setting"."key" IN ('job_pipeline', 'queue_daily_cap', 'apply_browser', 'answer_drafts',
        'recruiter_extract', 'recruiter_replies', 'follow_up_nudges', 'job_embeddings',
        'duplicate_threshold', 'board_poll', 'discovery_seed', 'job_match_assist'));
