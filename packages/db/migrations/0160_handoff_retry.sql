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
$$;--> statement-breakpoint
-- NS-420: the database's own check of the built-in "Your profile only" rule (migration 0155),
-- now also refusing a round of an application Paul sent back from a form's stop.
CREATE OR REPLACE FUNCTION approval_policy_profile_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  req approval_request%ROWTYPE;
BEGIN
  IF NEW.decided_by <> 'policy' OR NEW.rule_name <> 'Your profile only' THEN RETURN NULL; END IF;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF NEW.policy_set_id IS NOT NULL
    OR req.kind <> 'application_package'
    OR req.facts IS NULL
    OR coalesce(req.facts -> 'profileOnly', 'false'::jsonb) <> 'true'::jsonb
    OR coalesce(req.facts -> 'newAccount', 'false'::jsonb) = 'true'::jsonb
    OR coalesce((
      SELECT ks.enabled FROM kill_switch ks
      WHERE ks.candidate_id = req.candidate_id AND ks.subsystem = 'agent:profile-send'
      ORDER BY ks.position DESC LIMIT 1
    ), true) = false
    -- An application once offered "apply on the job site yourself" (#794): Paul may already have
    -- applied there, so no rule may send it (the Gate's applicationOfferedByHand; these codes are
    -- BY_HAND_OFFER_CODES, held equal by profile-rule-sql.test.ts). The package row is written in
    -- the same transaction as the decision, so at commit it is there.
    OR EXISTS (
      SELECT 1 FROM domain_event e
      WHERE e.candidate_id = req.candidate_id
        AND e.type = 'package.needs_human'
        AND e.aggregate IN (
          SELECT 'application:' || ap.application_id FROM application_package ap
          WHERE ap.request_id = NEW.request_id
          UNION
          SELECT 'application:' || gp.application_id FROM generic_application_package gp
          WHERE gp.request_id = NEW.request_id
        )
        AND jsonb_exists_any(e.payload -> 'reasons', ARRAY[
          'apply_by_hand', 'too_long', 'not_a_choice', 'missing_slot', 'unsafe_company',
          'no_choice_answer'
        ])
    )
    -- NS-420: an application Paul sent back from a form's stop (`retry`, `retry_not_sent`): it
    -- may have gone already, by Northstar's press or by his own hand on the site, so no rule sends
    -- it again (the Gate's applicationSentBackByPaul, sent_back_by_you).
    OR EXISTS (
      SELECT 1 FROM apply_handoff_done d
      JOIN apply_handoff h ON h.id = d.handoff_id
      JOIN apply_submission s ON s.id = h.submission_id
      WHERE d.candidate_id = req.candidate_id
        AND d.outcome IN ('retry', 'retry_not_sent')
        AND s.application_id IN (
          SELECT ap.application_id FROM application_package ap WHERE ap.request_id = NEW.request_id
          UNION
          SELECT gp.application_id FROM generic_application_package gp
          WHERE gp.request_id = NEW.request_id
        )
    )
  THEN
    RAISE EXCEPTION 'the profile rule approves only a package built from Paul''s own details'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
