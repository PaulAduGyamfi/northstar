ALTER TABLE "approval_decision" DROP CONSTRAINT "approval_decision_policy_fields";--> statement-breakpoint
ALTER TABLE "approval_decision" ADD CONSTRAINT "approval_decision_policy_fields" CHECK (("approval_decision"."decided_by" = 'policy' and "approval_decision"."decision" = 'approved' and "approval_decision"."rule_name" is not null
          and ("approval_decision"."policy_set_id" is not null or "approval_decision"."rule_name" in ('Your profile only', 'Prep plans by default', 'Follow-ups by default', 'Recruiter replies by default')))
        or ("approval_decision"."decided_by" = 'user' and "approval_decision"."policy_set_id" is null and "approval_decision"."rule_name" is null));--> statement-breakpoint
-- NS-408 (ADR-0053): the database's own checks of the built-in kind rules, on the pattern of
-- approval_policy_profile_check (0155). The kind of rule a policy decision used: a saved rule's
-- kind from its stored set, a built-in rule's from its name (BUILT_IN_KIND_RULES, held equal by
-- builtin-kind-rules.test.ts). Null for a rule this function doesn't know.
CREATE FUNCTION approval_policy_rule_kind(set_id uuid, rule text) RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN set_id IS NULL THEN CASE rule
      WHEN 'Prep plans by default' THEN 'prep_plan'
      WHEN 'Follow-ups by default' THEN 'follow_up_nudge'
      WHEN 'Recruiter replies by default' THEN 'recruiter_reply'
    END
    ELSE (
      SELECT r ->> 'kind' FROM approval_policy_set s, jsonb_array_elements(s.rules) r
      WHERE s.id = set_id AND r ->> 'name' = rule
      LIMIT 1
    )
  END;
$$;
--> statement-breakpoint
-- A graded recruiter email's current letter: Paul's newest regrade, else the weighted grade, else
-- the grader's own (ADR-0053 item 2). One rule for the Gate's code (isEligibleRecruiterReply), the
-- commit check below and the Gmail draft list (readApprovedReplies). Null for an ungraded email.
CREATE FUNCTION recruiter_current_letter(cand uuid, message text) RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce((
    SELECT rr.grade FROM recruiter_regrade rr
    WHERE rr.candidate_id = cand AND rr.gmail_message_id = message
    ORDER BY rr.position DESC LIMIT 1
  ), rg.weighted_grade, rg.grade)
  FROM recruiter_grade rg
  WHERE rg.candidate_id = cand AND rg.gmail_message_id = message
  LIMIT 1;
$$;
--> statement-breakpoint
-- Whether a reply body is exactly the fixed reply for a letter: the greeting, the thank-you and
-- that letter's sentence (the text isRecruiterReplyBody accepts, held equal by a test). An F, or
-- no letter, has no reply.
CREATE FUNCTION recruiter_reply_fits(body text, letter text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(
    (letter IN ('A', 'B') AND body ~ '^Hi( [A-Z][a-z]{1,39})?, Thank you for reaching out\. I''m interested in this role and would be glad to learn more about it\.$')
    OR (letter = 'C' AND body ~ '^Hi( [A-Z][a-z]{1,39})?, Thank you for reaching out\. Could you share more about the role, the team and the company\?$')
    OR (letter = 'D' AND body ~ '^Hi( [A-Z][a-z]{1,39})?, Thank you for reaching out\. This role isn''t the right fit for me right now, but I appreciate you thinking of me\.$'),
    false);
$$;
--> statement-breakpoint
-- A fixed-text kind's decision by a policy (a built-in rule, or Paul's own rule of that kind)
-- stands at commit only for its own request kind and while Paul hasn't paused the kind's switch
-- (no row means on): off means off, his own rule included (ADR-0053 item 1).
CREATE FUNCTION approval_policy_builtin_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  req approval_request%ROWTYPE;
  rule_kind text;
  pause text;
  wanted text;
BEGIN
  IF NEW.decided_by <> 'policy' THEN RETURN NULL; END IF;
  rule_kind := approval_policy_rule_kind(NEW.policy_set_id, NEW.rule_name);
  pause := CASE rule_kind
    WHEN 'prep_plan' THEN 'agent:auto-prep-plan'
    WHEN 'follow_up_nudge' THEN 'agent:auto-follow-up'
    WHEN 'recruiter_reply' THEN 'agent:auto-recruiter-reply'
  END;
  -- Not a fixed-text kind's rule: a set-less decision under another name is ADR-0050's own
  -- (approval_policy_profile_check) or refused by approval_decision_policy_fields.
  IF pause IS NULL THEN RETURN NULL; END IF;
  -- Worked out first: an IF condition ends at its first THEN, a CASE's included.
  wanted := CASE rule_kind WHEN 'prep_plan' THEN 'prep_plan' ELSE 'email_reply' END;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF req.kind <> wanted
    -- A built-in prep plan approval stands only for a plan requestPrepPlanApproval filed from a
    -- stored proposal: its prep_plan_request row is written in the same transaction, so at commit
    -- it is there.
    OR (NEW.policy_set_id IS NULL AND rule_kind = 'prep_plan'
      AND NOT EXISTS (SELECT 1 FROM prep_plan_request p WHERE p.request_id = NEW.request_id))
    OR coalesce((
      SELECT ks.enabled FROM kill_switch ks
      WHERE ks.candidate_id = req.candidate_id AND ks.subsystem = pause
      ORDER BY ks.position DESC LIMIT 1
    ), true) = false
  THEN
    RAISE EXCEPTION 'this kind''s rule can''t approve this request now'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approval_policy_builtin_check
  AFTER INSERT ON approval_decision
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION approval_policy_builtin_check();
--> statement-breakpoint
-- Migration 0132's check, now by the rule's kind (ADR-0053 item 3): a policy-approved email reply
-- stands at commit only in the fixed shape of its rule's kind. A nudge rule's reply is exactly a
-- nudge, unchanged from 0132. A recruiter reply rule's reply is exactly the greeting, the thank-you
-- and the sentence for its message's current letter: Paul's newest regrade, else the weighted
-- grade, else the grade (the same text isRecruiterReplyBody accepts, held equal by a test). Either
-- cites nothing, asks nothing and has no Reply-To on another domain. A rule of any other kind
-- never approves a reply.
CREATE OR REPLACE FUNCTION approval_policy_nudge_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  req approval_request%ROWTYPE;
  rule_kind text;
BEGIN
  IF NEW.decided_by <> 'policy' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF req.kind <> 'email_reply' THEN
    RETURN NULL;
  END IF;
  rule_kind := approval_policy_rule_kind(NEW.policy_set_id, NEW.rule_name);
  IF rule_kind = 'follow_up_nudge' AND EXISTS (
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
    RETURN NULL;
  END IF;
  IF rule_kind = 'recruiter_reply' AND EXISTS (
    SELECT 1 FROM reply_draft rd
    WHERE rd.request_id = NEW.request_id
      AND rd.cites = '[]'::jsonb
      AND rd.follow_ups = '[]'::jsonb
      AND NOT rd.reply_to_other_domain
      AND recruiter_reply_fits(rd.body, recruiter_current_letter(rd.candidate_id, rd.gmail_message_id))
  ) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'a policy can approve an email reply only in its rule''s fixed shape'
    USING ERRCODE = 'check_violation';
END;
$$;
