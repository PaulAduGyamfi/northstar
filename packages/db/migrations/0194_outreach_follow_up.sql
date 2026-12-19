ALTER TABLE "approval_withdrawal" DROP CONSTRAINT "approval_withdrawal_reason_valid";--> statement-breakpoint
ALTER TABLE "approval_withdrawal" DROP CONSTRAINT "approval_withdrawal_reason_matches_by";--> statement-breakpoint
ALTER TABLE "approval_withdrawal" ADD CONSTRAINT "approval_withdrawal_reason_valid" CHECK ("approval_withdrawal"."reason" in ('paul', 'content_changed', 'posting_closed','interview_cancelled','company_replied'));--> statement-breakpoint
ALTER TABLE "approval_withdrawal" ADD CONSTRAINT "approval_withdrawal_reason_matches_by" CHECK (("approval_withdrawal"."withdrawn_by" = 'user' and "approval_withdrawal"."reason" = 'paul') or ("approval_withdrawal"."withdrawn_by" = 'gateway' and "approval_withdrawal"."reason" = 'content_changed') or ("approval_withdrawal"."withdrawn_by" = 'system' and "approval_withdrawal"."reason" in ('posting_closed','interview_cancelled','company_replied')));--> statement-breakpoint
-- NS-538 slice 4c-3 (OUT-006): the system may close an open outreach follow-up when the company
-- answered: an email linked to one of the candidate's applications at the target's company, sent
-- from the company's own domain (verified_by = 'company'), received after the person was picked.
-- Only a follow-up (its own subject), never the first note. Otherwise as 0182.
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
    )) OR
    (req.kind = 'outreach' AND NEW.reason = 'company_replied' AND EXISTS (
      SELECT 1 FROM outreach_draft od
      JOIN outreach_target t ON t.id = od.target_id AND t.candidate_id = od.candidate_id
      JOIN application a ON a.id = t.application_id AND a.candidate_id = t.candidate_id
      JOIN job j ON j.id = a.job_id AND j.candidate_id = t.candidate_id
      JOIN job oj ON oj.company_id = j.company_id AND oj.candidate_id = t.candidate_id
      JOIN application oa ON oa.job_id = oj.id AND oa.candidate_id = t.candidate_id
      JOIN mail_link m ON m.application_id = oa.id AND m.candidate_id = t.candidate_id
      WHERE od.request_id = req.id AND od.candidate_id = req.candidate_id
        AND req.subject = 'outreach_follow_up:' || od.target_id::text
        AND m.verified_by = 'company'
        AND m.received_at >= t.created_at
    ))) THEN
    RAISE EXCEPTION 'no matching closure for this request' USING ERRCODE = 'check_violation';
  END IF;
  NEW.withdrawn_at := northstar_gate_now();
  RETURN NEW;
END;
$$;
