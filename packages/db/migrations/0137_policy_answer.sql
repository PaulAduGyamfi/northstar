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
    -- ADR-0043: a policy may also approve a prep plan and an email reply. Which replies qualify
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
CREATE FUNCTION approval_policy_answer_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  req approval_request%ROWTYPE;
  draft answer_draft%ROWTYPE;
  sentence jsonb;
  cite jsonb;
  source_text text;
  quote_text text;
BEGIN
  IF NEW.decided_by <> 'policy' THEN RETURN NULL; END IF;
  SELECT * INTO req FROM approval_request WHERE id = NEW.request_id;
  IF req.kind <> 'answer' THEN RETURN NULL; END IF;
  IF req.actor <> 'system' OR NOT EXISTS (
    SELECT 1 FROM answer_draft ad
    WHERE ad.request_id = NEW.request_id
      AND ad.candidate_id = req.candidate_id
      AND ad.request_kind = 'answer'
      AND ad.content_sha256 = req.content_sha256
      AND ad.grounding IS NOT NULL
      AND jsonb_typeof(ad.grounding->'sentences') = 'array'
      AND jsonb_array_length(ad.grounding->'sentences') > 0
      AND ad.grounding->'followUps' = '[]'::jsonb
      AND ad.short_text = (
        SELECT string_agg(btrim(s->>'text'), ' ' ORDER BY ord)
        FROM jsonb_array_elements(ad.grounding->'sentences') WITH ORDINALITY AS sentences(s, ord)
      )
  ) THEN
    RAISE EXCEPTION 'a policy can approve an answer only from a grounded Gate draft'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO draft FROM answer_draft WHERE request_id = NEW.request_id;
  -- Independently check every quoted source at commit. The application Gate also runs its
  -- fuller name/number provenance validator inside the filing transaction; this guard prevents
  -- a direct policy-decision insert from claiming nonexistent or stale evidence.
  FOR sentence IN SELECT value FROM jsonb_array_elements(draft.grounding->'sentences') LOOP
    IF jsonb_typeof(sentence->'cites') <> 'array' OR
      jsonb_array_length(sentence->'cites') = 0 THEN
      RAISE EXCEPTION 'a policy answer sentence needs citations' USING ERRCODE = 'check_violation';
    END IF;
    FOR cite IN SELECT value FROM jsonb_array_elements(sentence->'cites') LOOP
      source_text := NULL;
      IF draft.story_ids ? (cite->>'id') THEN
        SELECT concat_ws(' ', situation, task, action, result) INTO source_text
        FROM story WHERE id = (cite->>'id')::uuid AND candidate_id = req.candidate_id
          AND status = 'approved';
      ELSIF draft.atom_ids ? (cite->>'id') THEN
        SELECT a.source_quote INTO source_text
        FROM experience_atom a JOIN profile_source p ON p.id = a.source_id
        WHERE a.id = (cite->>'id')::uuid AND a.candidate_id = req.candidate_id
          AND p.candidate_id = req.candidate_id AND p.kind = 'resume'
          AND p.superseded_at IS NULL;
      END IF;
      quote_text := btrim(regexp_replace(lower(coalesce(cite->>'quote', '')),
        '[^[:alnum:]]+', ' ', 'g'));
      IF source_text IS NULL OR quote_text = '' OR
        position(' ' || quote_text || ' ' IN ' ' ||
          btrim(regexp_replace(lower(source_text), '[^[:alnum:]]+', ' ', 'g')) || ' ') = 0 THEN
        RAISE EXCEPTION 'a policy answer citation has no current approved source'
          USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approval_policy_answer_check
  AFTER INSERT ON approval_decision
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION approval_policy_answer_check();
