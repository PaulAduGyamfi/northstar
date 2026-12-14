-- Fixed post-click evidence codes only; approval and submit ledgers are unchanged.
ALTER TABLE "submission_diagnostic" DROP CONSTRAINT "submission_diagnostic_steps_codes";--> statement-breakpoint
ALTER TABLE "submission_diagnostic" ADD CONSTRAINT "submission_diagnostic_steps_codes" CHECK (jsonb_typeof("submission_diagnostic"."steps") = 'array'
        and jsonb_array_length("submission_diagnostic"."steps") <= 8
        and not jsonb_path_exists("submission_diagnostic"."steps", '$[*] ? (@.type() != "object" || @.step.type() != "string" || @.outcome.type() != "string" || exists(@.keyvalue() ? (@.key != "step" && @.key != "outcome")) || !(@.step == "open" || @.step == "fill" || @.step == "submit" || @.step == "close") || !(@.outcome == "done" || @.outcome == "challenge" || @.outcome == "changed" || @.outcome == "timed_out" || @.outcome == "failed" || @.outcome == "validation_failed" || @.outcome == "unconfirmed"))'));
