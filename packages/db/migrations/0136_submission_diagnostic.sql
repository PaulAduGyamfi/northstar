CREATE TABLE "submission_diagnostic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"steps" jsonb NOT NULL,
	"screenshot_png" "bytea",
	"screenshot_sha256" text,
	"captured_at" timestamp with time zone NOT NULL,
	CONSTRAINT "submission_diagnostic_one_per_submission" UNIQUE("submission_id"),
	CONSTRAINT "submission_diagnostic_reason_valid" CHECK ("submission_diagnostic"."reason" in ('captcha', 'login', 'mfa', 'account', 'unmapped_required', 'form_changed', 'no_confirmation', 'driver_error', 'outcome_unknown', 'status_conflict')),
	CONSTRAINT "submission_diagnostic_steps_codes" CHECK (jsonb_typeof("submission_diagnostic"."steps") = 'array'
        and jsonb_array_length("submission_diagnostic"."steps") <= 8
        and not jsonb_path_exists("submission_diagnostic"."steps", '$[*] ? (@.type() != "object" || @.step.type() != "string" || @.outcome.type() != "string" || exists(@.keyvalue() ? (@.key != "step" && @.key != "outcome")) || !(@.step == "open" || @.step == "fill" || @.step == "submit" || @.step == "close") || !(@.outcome == "done" || @.outcome == "challenge" || @.outcome == "changed" || @.outcome == "timed_out" || @.outcome == "failed"))')),
	CONSTRAINT "submission_diagnostic_screenshot_size" CHECK (octet_length("submission_diagnostic"."screenshot_png") <= 5242880),
	CONSTRAINT "submission_diagnostic_screenshot_sha256" CHECK (("submission_diagnostic"."screenshot_png" is null and "submission_diagnostic"."screenshot_sha256" is null)
        or ("submission_diagnostic"."screenshot_sha256" = encode(sha256("submission_diagnostic"."screenshot_png"), 'hex')))
);
--> statement-breakpoint
ALTER TABLE "submission_diagnostic" ADD CONSTRAINT "submission_diagnostic_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_diagnostic" ADD CONSTRAINT "submission_diagnostic_submission_same_candidate_fk" FOREIGN KEY ("submission_id","candidate_id") REFERENCES "public"."apply_submission"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- What the browser saw when a submission stopped is append-only (NS-358, ADR-0012), like
-- submission_proof: one row per submission, never edited or removed. Reuses the Approval Gate's
-- reject function (migration 0016), then grants the app role by the NS-212 rule (migration 0065).
CREATE TRIGGER submission_diagnostic_no_update_or_delete
  BEFORE UPDATE OR DELETE ON submission_diagnostic
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER submission_diagnostic_no_truncate
  BEFORE TRUNCATE ON submission_diagnostic
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
