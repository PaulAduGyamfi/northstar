-- NS-552 (ADR-0093): the built-in "Your profile only" rule approves only on a job site Paul has
-- switched on. Replaces 0183's function with one more condition; the trigger is unchanged.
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
          'no_choice_answer', 'page_challenge', 'not_a_form', 'no_apply_page', 'account_wall_not_ready', 'required_disclosure'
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
    -- NS-552 (ADR-0093): only on a job site the rule may ever send on (PROFILE_RULE_SITES, held
    -- equal by profile-rule-sql.test.ts), and only while Paul has switched that site on: its
    -- switch's newest row says enabled, and no row means off, unlike every other switch.
    OR coalesce(req.facts ->> 'site', '') <> ALL (ARRAY['greenhouse', 'lever', 'ashby'])
    OR coalesce((
      SELECT ks.enabled FROM kill_switch ks
      WHERE ks.candidate_id = req.candidate_id
        AND ks.subsystem = 'agent:profile-send.' || (req.facts ->> 'site')
      ORDER BY ks.position DESC LIMIT 1
    ), false) = false
  THEN
    RAISE EXCEPTION 'the profile rule approves only a package built from Paul''s own details'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
