ALTER TABLE "reply_draft_claim" DROP CONSTRAINT "reply_draft_claim_attempt_range";--> statement-breakpoint
ALTER TABLE "prep_write_claim" DROP CONSTRAINT "prep_write_claim_attempt_range";--> statement-breakpoint
ALTER TABLE "reply_draft_claim" ADD CONSTRAINT "reply_draft_claim_attempt_range" CHECK ("reply_draft_claim"."attempt" between 1 and 10000);--> statement-breakpoint
ALTER TABLE "prep_write_claim" ADD CONSTRAINT "prep_write_claim_attempt_range" CHECK ("prep_write_claim"."attempt" between 1 and 10000);
