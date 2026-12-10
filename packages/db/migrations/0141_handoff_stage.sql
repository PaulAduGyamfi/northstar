ALTER TABLE "apply_handoff_done" DROP CONSTRAINT "apply_handoff_done_outcome_valid";--> statement-breakpoint
ALTER TABLE "apply_handoff" ADD COLUMN "stage" text DEFAULT 'form' NOT NULL;--> statement-breakpoint
ALTER TABLE "apply_handoff" ADD CONSTRAINT "apply_handoff_stage_valid" CHECK ("apply_handoff"."stage" in ('form', 'account'));--> statement-breakpoint
ALTER TABLE "apply_handoff_done" ADD CONSTRAINT "apply_handoff_done_outcome_valid" CHECK ("apply_handoff_done"."outcome" in ('submitted', 'gave_up', 'account_ready'));