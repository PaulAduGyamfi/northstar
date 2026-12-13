ALTER TABLE "bank_answer" ALTER COLUMN "approval_decision_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "bank_answer" ADD COLUMN "authored_by_user" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "bank_answer" ADD CONSTRAINT "bank_answer_user_authorship" CHECK (("approval_decision_id" is null) = "authored_by_user");
