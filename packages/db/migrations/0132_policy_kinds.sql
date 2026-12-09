-- NS-352 (ADR-0043): Paul's auto-approve rules may cover interview prep plans and follow-up
-- nudges, besides application packages. Everything else is migration 0057's guard, unchanged.
CREATE OR REPLACE FUNCTION approval_decision_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  req approval_request%ROWTYPE;
BEGIN
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM approval_withdrawal w WHERE w.request_id = NEW.request_id) THEN
    RAISE EXCEPTION 'this request was withdrawn'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM approval_decision d
    WHERE d.request_id = NEW.request_id
      AND NOT EXISTS (SELECT 1 FROM approval_undo u WHERE u.decision_id = d.id)
  ) THEN
    RAISE EXCEPTION 'approval request already has a live decision'
      USING ERRCODE = 'unique_violation';
  END IF;
  IF NEW.decided_by = 'policy' THEN
    -- ADR-0043: a policy may also approve a prep plan and an email reply. Which replies qualify
    -- (follow-up nudges only) is checked at commit by approval_policy_nudge_check below: a reply's
    -- draft row is written after its request, so this trigger can't see the body yet.
    IF req.kind NOT IN ('application_package', 'prep_plan', 'email_reply') THEN
      RAISE EXCEPTION 'a policy can''t approve this kind of request'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (
      SELECT 1 FROM approval_request r
      JOIN approval_decision d ON d.request_id = r.id
      WHERE r.candidate_id = req.candidate_id AND r.subject = req.subject
        AND (d.decision = 'rejected'
          OR EXISTS (SELECT 1 FROM approval_undo u WHERE u.decision_id = d.id))
    ) OR EXISTS (
      SELECT 1 FROM approval_request r
      JOIN approval_withdrawal w ON w.request_id = r.id
      WHERE r.candidate_id = req.candidate_id AND r.subject = req.subject
        AND w.withdrawn_by = 'user'
    ) THEN
      RAISE EXCEPTION 'Paul rejected, undid or withdrew this subject before; it waits for him'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.decided_at := northstar_gate_now();
  NEW.effective_at := CASE WHEN req.kind = 'vault_reveal' THEN NEW.decided_at
    ELSE NEW.decided_at + interval '2 minutes' END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- The database's own check that a policy approved only a follow-up nudge among email replies
-- (ADR-0043 item 4). A reply's draft row is written after its request and decision, in the same
-- transaction, so this runs at commit (a deferred constraint trigger): the policy decision stands
-- only when its request's stored draft is exactly a nudge (the same text `isNudgeBody` accepts,
-- held equal by a test), cites nothing, asks nothing, has no Reply-To on another domain, answers an
-- email the company's own domain vouched for on an application in a nudge stage, and goes to an
-- address on one of that company's own domains Paul entered (the newest row per domain an `add`).
-- Anything else rolls the whole filing back.
CREATE OR REPLACE FUNCTION approval_policy_nudge_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  req approval_request%ROWTYPE;
BEGIN
  IF NEW.decided_by <> 'policy' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF req.kind <> 'email_reply' THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM reply_draft rd
    JOIN mail_link ml ON ml.candidate_id = rd.candidate_id
      AND ml.gmail_message_id = rd.gmail_message_id
    JOIN application a ON a.id = ml.application_id AND a.candidate_id = ml.candidate_id
    JOIN job j ON j.id = a.job_id AND j.candidate_id = a.candidate_id
    JOIN company_domain cd ON cd.candidate_id = rd.candidate_id AND cd.company_id = j.company_id
      AND cd.domain = lower(split_part(rd.to_address, '@', 2))
    WHERE rd.request_id = NEW.request_id
      AND a.status IN ('submitted', 'confirmed', 'in_process')
      AND cd.action = 'add'
      AND NOT EXISTS (
        SELECT 1 FROM company_domain later
        WHERE later.candidate_id = cd.candidate_id AND later.company_id = cd.company_id
          AND later.domain = cd.domain AND later.position > cd.position
      )
      AND rd.body ~ '^Hi( [A-Z][a-z]{1,39})?, (I''m following up on my application and would be glad to hear about next steps\.|I''m following up on where things stand in the process and would be glad to hear about next steps\.) Thank you\.$'
      AND rd.cites = '[]'::jsonb
      AND rd.follow_ups = '[]'::jsonb
      AND NOT rd.reply_to_other_domain
      AND ml.verified_by = 'company'
  ) THEN
    RAISE EXCEPTION 'a policy can approve an email reply only when it is a follow-up nudge'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approval_policy_nudge_check
  AFTER INSERT ON approval_decision
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION approval_policy_nudge_check();
