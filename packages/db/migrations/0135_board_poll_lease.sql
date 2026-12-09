CREATE TABLE "board_poll_lease" (
	"candidate_id" uuid PRIMARY KEY NOT NULL,
	"holder" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "company_watch" ADD COLUMN "consecutive_empty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "board_poll_lease" ADD CONSTRAINT "board_poll_lease_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_watch" ADD CONSTRAINT "company_watch_empty_nonnegative" CHECK ("company_watch"."consecutive_empty" >= 0);--> statement-breakpoint
-- The board-poll lease is state, not history (NS-356): one row per candidate, taken, renewed and
-- released in place, like worker_heartbeat, so no append-only trigger. Grants the app role by the
-- NS-212 rule (migration 0065): SELECT, INSERT, UPDATE and DELETE on a table no trigger guards.
SELECT northstar_grant_app_role();
