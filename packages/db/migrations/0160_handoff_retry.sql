ALTER TABLE "apply_handoff_done" DROP CONSTRAINT "apply_handoff_done_outcome_valid";--> statement-breakpoint
ALTER TABLE "apply_handoff_done" ADD CONSTRAINT "apply_handoff_done_outcome_valid" CHECK ("apply_handoff_done"."outcome" in ('submitted', 'gave_up', 'account_ready', 'retry', 'retry_not_sent'));--> statement-breakpoint
-- NS-420: Paul's "Prepare it again" on a form's stop. `retry` closes a form-stage handoff whose
-- submission has no press row (the form can't have gone out); `retry_not_sent` is his own word
-- that it didn't go through after a press. Neither ever closes an account step's handoff, which has
-- `account_ready`. The handoff's row is locked first, as resolving it does.
CREATE OR REPLACE FUNCTION apply_handoff_done_retry_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  handoff_stage text;
  pressed boolean;
BEGIN
  IF NEW.outcome NOT IN ('retry', 'retry_not_sent') THEN
    RETURN NEW;
  END IF;
  SELECT h.stage,
    EXISTS (SELECT 1 FROM apply_submission_press p WHERE p.submission_id = h.submission_id)
    INTO handoff_stage, pressed
    FROM apply_handoff h
    WHERE h.id = NEW.handoff_id AND h.candidate_id = NEW.candidate_id
    FOR UPDATE;
  IF handoff_stage IS DISTINCT FROM 'form' THEN
    RAISE EXCEPTION 'apply_handoff_done: a retry closes only a form''s handoff'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.outcome = 'retry' AND pressed THEN
    RAISE EXCEPTION 'apply_handoff_done: submit was pressed, so only Paul''s word may retry it'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER apply_handoff_done_retry_guard
  BEFORE INSERT ON apply_handoff_done
  FOR EACH ROW EXECUTE FUNCTION apply_handoff_done_retry_guard();--> statement-breakpoint
-- One live submission per application (APPLY-009, RES-006), as in migration 0141, with one more
-- release: a form's stop Paul sent back to be prepared (`retry`, `retry_not_sent`). The approval
-- behind it stays spent (`apply_submission_decision_unique`), so the next round needs a new one.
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
        WHERE h.submission_id = s.id
          AND ((h.stage = 'account' AND d.outcome = 'account_ready')
            OR (h.stage = 'form' AND d.outcome IN ('retry', 'retry_not_sent')))
      )
  ) THEN
    RAISE EXCEPTION 'apply_submission: one submission per application'
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
