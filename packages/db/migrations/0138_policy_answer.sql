-- NS-365: a policy may approve only a grounded answer draft filed by the Gate.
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
    -- ADR-0043: a policy may also approve a prep plan, an email reply and (NS-365) a grounded
    -- answer draft, checked at commit by approval_policy_answer_check. Which replies qualify
    -- (follow-up nudges only) is checked at commit by approval_policy_nudge_check below: a reply's
    -- draft row is written after its request, so this trigger can't see the body yet.
    IF req.kind NOT IN ('application_package', 'prep_plan', 'email_reply', 'answer') THEN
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
-- The one grounding rule the database holds (NS-365), used by the commit-time check below and,
-- before a policy decision is filed, by the Gate's own code (answer-draft-write.ts), so the two
-- can never disagree: a draft the code would pass but this would refuse waits for Paul instead of
-- rolling the whole filing back. It is the backstop, looser than the code's validator (no names
-- or numbers): every sentence cites, the joined trimmed sentences are the stored text, there are
-- no follow-ups, no long text, and each cite's quote appears whole-word, case and punctuation aside, in an
-- approved story's four parts (never its title) or a line of the current resume.
CREATE FUNCTION answer_grounding_ok(
  cand uuid, grounding jsonb, story_ids jsonb, atom_ids jsonb, short_text text, long_text text
) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  sentence jsonb;
  cite jsonb;
  source_text text;
  quote_text text;
BEGIN
  -- Only the short text is grounded sentence by sentence: a draft with a long text never qualifies.
  IF long_text IS NOT NULL OR grounding IS NULL
    OR jsonb_typeof(grounding->'sentences') IS DISTINCT FROM 'array'
    OR jsonb_array_length(grounding->'sentences') = 0
    OR grounding->'followUps' IS DISTINCT FROM '[]'::jsonb
    OR short_text IS DISTINCT FROM (
      SELECT string_agg(btrim(s->>'text'), ' ' ORDER BY ord)
      FROM jsonb_array_elements(grounding->'sentences') WITH ORDINALITY AS sentences(s, ord)
    ) THEN
    RETURN false;
  END IF;
  FOR sentence IN SELECT value FROM jsonb_array_elements(grounding->'sentences') LOOP
    IF jsonb_typeof(sentence->'cites') IS DISTINCT FROM 'array' OR
      jsonb_array_length(sentence->'cites') = 0 THEN
      RETURN false;
    END IF;
    FOR cite IN SELECT value FROM jsonb_array_elements(sentence->'cites') LOOP
      source_text := NULL;
      IF story_ids ? (cite->>'id') THEN
        SELECT concat_ws(' ', s.situation, s.task, s.action, s.result) INTO source_text
        FROM story s WHERE s.id = (cite->>'id')::uuid AND s.candidate_id = cand
          AND s.status = 'approved';
      ELSIF atom_ids ? (cite->>'id') THEN
        SELECT a.source_quote INTO source_text
        FROM experience_atom a JOIN profile_source p ON p.id = a.source_id
        WHERE a.id = (cite->>'id')::uuid AND a.candidate_id = cand
          AND p.candidate_id = cand AND p.kind = 'resume' AND p.superseded_at IS NULL;
      END IF;
      quote_text := btrim(regexp_replace(lower(coalesce(cite->>'quote', '')),
        '[^[:alnum:]]+', ' ', 'g'));
      IF source_text IS NULL OR quote_text = '' OR
        position(' ' || quote_text || ' ' IN ' ' ||
          btrim(regexp_replace(lower(source_text), '[^[:alnum:]]+', ' ', 'g')) || ' ') = 0 THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END;
$$;
--> statement-breakpoint
-- At commit, a policy's approval of an answer stands only on a grounded draft the Gate filed
-- (`actor = 'system'`: a typed answer never qualifies) whose stored grounding passes the rule
-- above. A direct policy-decision insert can't claim missing or stale evidence.
CREATE FUNCTION approval_policy_answer_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  req approval_request%ROWTYPE;
  draft answer_draft%ROWTYPE;
BEGIN
  IF NEW.decided_by <> 'policy' THEN RETURN NULL; END IF;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF req.kind <> 'answer' THEN RETURN NULL; END IF;
  SELECT * INTO draft FROM answer_draft ad
  WHERE ad.request_id = NEW.request_id AND ad.candidate_id = req.candidate_id
    AND ad.request_kind = 'answer' AND ad.content_sha256 = req.content_sha256;
  IF req.actor <> 'system' OR NOT FOUND OR NOT answer_grounding_ok(
    draft.candidate_id, draft.grounding, draft.story_ids, draft.atom_ids, draft.short_text,
    draft.long_text
  ) THEN
    RAISE EXCEPTION 'a policy can approve an answer only from a grounded Gate draft'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approval_policy_answer_check
  AFTER INSERT ON approval_decision
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION approval_policy_answer_check();
