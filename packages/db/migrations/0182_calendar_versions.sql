ALTER TABLE interview_detection ADD COLUMN cancelled boolean NOT NULL DEFAULT false,
DROP CONSTRAINT interview_detection_version_range,
ADD CONSTRAINT interview_detection_version_range CHECK (version BETWEEN 1 AND 10 OR (version = 11 AND cancelled));
--> statement-breakpoint
ALTER TABLE northstar_calendar ADD COLUMN generation integer NOT NULL DEFAULT 1,
ADD COLUMN forgotten boolean NOT NULL DEFAULT false,
DROP CONSTRAINT northstar_calendar_one_per_candidate,
ADD CONSTRAINT northstar_calendar_generation UNIQUE(candidate_id,generation);
--> statement-breakpoint
ALTER TABLE "approval_withdrawal" DROP CONSTRAINT "approval_withdrawal_reason_valid";--> statement-breakpoint
ALTER TABLE "approval_withdrawal" DROP CONSTRAINT "approval_withdrawal_reason_matches_by";--> statement-breakpoint
ALTER TABLE "approval_withdrawal" ADD CONSTRAINT "approval_withdrawal_reason_valid" CHECK ("approval_withdrawal"."reason" in ('paul', 'content_changed', 'posting_closed','interview_cancelled'));--> statement-breakpoint
ALTER TABLE "approval_withdrawal" ADD CONSTRAINT "approval_withdrawal_reason_matches_by" CHECK (("approval_withdrawal"."withdrawn_by" = 'user' and "approval_withdrawal"."reason" = 'paul') or ("approval_withdrawal"."withdrawn_by" = 'gateway' and "approval_withdrawal"."reason" = 'content_changed') or ("approval_withdrawal"."withdrawn_by" = 'system' and "approval_withdrawal"."reason" in ('posting_closed','interview_cancelled')));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION approval_withdrawal_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  req approval_request%ROWTYPE;
  live approval_decision%ROWTYPE;
BEGIN
  -- In id order, so two withdrawals racing on one request lock its decisions the same way.
  PERFORM 1 FROM approval_decision WHERE request_id = NEW.request_id ORDER BY id FOR UPDATE;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(req.candidate_id::text || req.subject, 0));
  IF req.kind = 'vault_reveal' THEN
    RAISE EXCEPTION 'a reveal approval is never withdrawn'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT d.* INTO live FROM approval_decision d
    WHERE d.request_id = NEW.request_id
      AND NOT EXISTS (SELECT 1 FROM approval_undo u WHERE u.decision_id = d.id)
    FOR UPDATE;
  IF live.id IS NOT NULL AND live.decision = 'rejected' THEN
    RAISE EXCEPTION 'this request was rejected; it is already closed'
      USING ERRCODE = 'check_violation';
  END IF;
  -- A gateway only meets changed content when it acts, which is after the undo window; inside
  -- the window the approval is still Paul's to undo, so a gateway may not close it first.
  IF NEW.withdrawn_by = 'gateway' AND (live.id IS NULL OR live.decision <> 'approved'
      OR live.effective_at > northstar_gate_now()) THEN
    RAISE EXCEPTION 'a gateway may only withdraw an approval that has taken effect'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.withdrawn_by = 'system' AND NOT (
    (req.kind = 'application_package' AND NEW.reason = 'posting_closed') OR
    (req.kind = 'prep_plan' AND NEW.reason = 'interview_cancelled' AND EXISTS (
      SELECT 1 FROM prep_plan_request p JOIN interview_detection d ON d.id = p.detection_id
      JOIN interview_detection n ON n.application_id = d.application_id AND n.calendar_event_id = d.calendar_event_id
        AND n.candidate_id = d.candidate_id AND n.version > d.version AND n.cancelled
      WHERE p.request_id = req.id AND p.candidate_id = req.candidate_id AND d.candidate_id = req.candidate_id
    ))) THEN
    RAISE EXCEPTION 'no matching closure for this request' USING ERRCODE = 'check_violation';
  END IF;
  NEW.withdrawn_at := northstar_gate_now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TABLE "apply_account_press" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"candidate_id" uuid NOT NULL,
	"pressed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apply_account_press" ADD CONSTRAINT "apply_account_press_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_account_press" ADD CONSTRAINT "apply_account_press_submission_same_candidate_fk" FOREIGN KEY ("submission_id","candidate_id") REFERENCES "public"."apply_submission"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- A press is append-only (NS-389, ADR-0012): written once, right before the driver starts
-- sign-in, never edited or removed, so a crash mid-press still counts toward APPLY-007's pacing.
-- Reuses the Approval Gate's reject function (migration 0016).
CREATE TRIGGER apply_account_press_no_update_or_delete
  BEFORE UPDATE OR DELETE ON apply_account_press
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER apply_account_press_no_truncate
  BEFORE TRUNCATE ON apply_account_press
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
--> statement-breakpoint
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
          'no_choice_answer', 'page_challenge', 'not_a_form', 'no_apply_page', 'account_wall_not_ready'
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
