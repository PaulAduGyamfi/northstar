ALTER TABLE "apply_handoff_done" DROP CONSTRAINT "apply_handoff_done_outcome_valid";--> statement-breakpoint
ALTER TABLE "apply_handoff_done" ADD CONSTRAINT "apply_handoff_done_outcome_valid" CHECK ("apply_handoff_done"."outcome" in ('submitted', 'gave_up', 'account_ready', 'retry', 'retry_not_sent', 'mail_confirmed'));--> statement-breakpoint
-- NS-427: a confirmation email from the company's own domain clears a handoff (clearHandoffByMail).
-- `mail_confirmed` closes only a form's handoff whose submission pressed submit and then stopped
-- where the form may have gone out (MAY_HAVE_GONE_REASONS in packages/db): the email says that
-- form went through, never one that can't have. The handoff's row is locked first, as resolving
-- it does.
CREATE OR REPLACE FUNCTION apply_handoff_done_mail_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  handoff_stage text;
  stop_reason text;
  pressed boolean;
BEGIN
  IF NEW.outcome <> 'mail_confirmed' THEN
    RETURN NEW;
  END IF;
  SELECT h.stage, s.reason,
    EXISTS (SELECT 1 FROM apply_submission_press p WHERE p.submission_id = h.submission_id)
    INTO handoff_stage, stop_reason, pressed
    FROM apply_handoff h
    JOIN apply_submission s ON s.id = h.submission_id
    WHERE h.id = NEW.handoff_id AND h.candidate_id = NEW.candidate_id
    FOR UPDATE OF h;
  IF handoff_stage IS DISTINCT FROM 'form'
    OR stop_reason IS NULL
    OR stop_reason NOT IN ('no_confirmation', 'driver_error', 'outcome_unknown')
    OR NOT pressed THEN
    RAISE EXCEPTION 'apply_handoff_done: an email clears only a pressed form stop that may have gone out'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER apply_handoff_done_mail_guard
  BEFORE INSERT ON apply_handoff_done
  FOR EACH ROW EXECUTE FUNCTION apply_handoff_done_mail_guard();
