ALTER TABLE "worker_heartbeat" DROP CONSTRAINT "worker_heartbeat_readiness_known";--> statement-breakpoint
ALTER TABLE "worker_heartbeat" ADD CONSTRAINT "worker_heartbeat_readiness_known" CHECK ("worker_heartbeat"."readiness" is null or ("worker_heartbeat"."readiness" in ('no_browser', 'headless_shell', 'start_failed', 'setting_unreadable') and "worker_heartbeat"."queue" = 'apply-browser'));
