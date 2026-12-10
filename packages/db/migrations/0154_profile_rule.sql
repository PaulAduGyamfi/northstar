ALTER TABLE "approval_decision" DROP CONSTRAINT "approval_decision_policy_fields";--> statement-breakpoint
ALTER TABLE "approval_decision" ADD CONSTRAINT "approval_decision_policy_fields" CHECK (("approval_decision"."decided_by" = 'policy' and "approval_decision"."decision" = 'approved' and "approval_decision"."rule_name" is not null
          and ("approval_decision"."policy_set_id" is not null or "approval_decision"."rule_name" = 'Your profile only'))
        or ("approval_decision"."decided_by" = 'user' and "approval_decision"."policy_set_id" is null and "approval_decision"."rule_name" is null));--> statement-breakpoint
-- NS-407 (ADR-0050): the database's own check of the built-in "Your profile only" rule, on the
-- pattern of approval_policy_nudge_check and approval_policy_answer_check. A policy decision that
-- names it stands at commit only for an application package whose stored facts the Gate derived
-- as built only from Paul's own details (profileOnly), with no new account, while Paul hasn't
-- paused its switch (agent:profile-send; no row means on). Any other policy decision with no
-- policy set was already refused by approval_decision_policy_fields.
CREATE FUNCTION approval_policy_profile_check() RETURNS trigger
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
  THEN
    RAISE EXCEPTION 'the profile rule approves only a package built from Paul''s own details'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approval_policy_profile_check
  AFTER INSERT ON approval_decision
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION approval_policy_profile_check();
