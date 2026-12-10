ALTER TABLE "apply_submission" DROP CONSTRAINT "apply_submission_application_unique";--> statement-breakpoint
ALTER TABLE "apply_handoff_done" DROP CONSTRAINT "apply_handoff_done_outcome_valid";--> statement-breakpoint
ALTER TABLE "apply_handoff" ADD COLUMN "stage" text DEFAULT 'form' NOT NULL;--> statement-breakpoint
ALTER TABLE "apply_submission" ADD CONSTRAINT "apply_submission_decision_unique" UNIQUE("candidate_id","decision_id");--> statement-breakpoint
ALTER TABLE "apply_handoff" ADD CONSTRAINT "apply_handoff_stage_valid" CHECK ("apply_handoff"."stage" in ('form', 'account'));--> statement-breakpoint
ALTER TABLE "apply_handoff_done" ADD CONSTRAINT "apply_handoff_done_outcome_valid" CHECK ("apply_handoff_done"."outcome" in ('submitted', 'gave_up', 'account_ready'));--> statement-breakpoint
-- One live submission per application (APPLY-009, RES-006), in place of the unique key dropped
-- above: a new row is refused while the application has any earlier row, unless every earlier
-- row is an account step's stop (stage 'account') that Paul closed as 'account_ready' (NS-322
-- slice 3d-2c, ADR-0039 item 7). Those runs stopped before the application form opened, so they
-- sent nothing. The application's row is locked first, so two inserts can't both pass.
CREATE OR REPLACE FUNCTION apply_submission_one_per_application() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM application WHERE id = NEW.application_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM apply_submission s
    WHERE s.candidate_id = NEW.candidate_id
      AND s.application_id = NEW.application_id
      AND NOT EXISTS (
        SELECT 1 FROM apply_handoff h
        JOIN apply_handoff_done d ON d.handoff_id = h.id
        WHERE h.submission_id = s.id AND h.stage = 'account' AND d.outcome = 'account_ready'
      )
  ) THEN
    RAISE EXCEPTION 'apply_submission: one submission per application'
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER apply_submission_one_per_application
  BEFORE INSERT ON apply_submission
  FOR EACH ROW EXECUTE FUNCTION apply_submission_one_per_application();
