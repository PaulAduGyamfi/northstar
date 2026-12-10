ALTER TABLE "answer_draft" DROP CONSTRAINT "answer_draft_kind";--> statement-breakpoint
ALTER TABLE "answer_draft" ADD COLUMN "question" text;--> statement-breakpoint
ALTER TABLE "answer_draft" ADD CONSTRAINT "answer_draft_this_application_question" CHECK (("answer_draft"."kind" = 'this_application') = ("answer_draft"."question" is not null));--> statement-breakpoint
ALTER TABLE "answer_draft" ADD CONSTRAINT "answer_draft_this_application_field_id" CHECK (("answer_draft"."kind" = 'this_application') = ("answer_draft"."canonical_id" ~ '^field-[0-9a-f]{16}$'));--> statement-breakpoint
ALTER TABLE "answer_draft" ADD CONSTRAINT "answer_draft_question_shape" CHECK ("answer_draft"."question" is null or (char_length("answer_draft"."question") between 1 and 1000 and "answer_draft"."question" !~ '[[:cntrl:]]'));--> statement-breakpoint
ALTER TABLE "answer_draft" ADD CONSTRAINT "answer_draft_kind" CHECK ("answer_draft"."kind" in ('reusable_narrative', 'company_specific', 'this_application'));--> statement-breakpoint
-- NS-374 item 10: an answer for one application only (kind this_application) is never approved by
-- a rule. The code never files one as eligible; this keeps the database's own check in step with
-- it, so the two never disagree (NS-365's rule).
CREATE OR REPLACE FUNCTION approval_policy_answer_check() RETURNS trigger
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
  IF req.actor <> 'system' OR NOT FOUND OR draft.kind = 'this_application'
    OR NOT answer_grounding_ok(
      draft.candidate_id, draft.grounding, draft.story_ids, draft.atom_ids, draft.short_text,
      draft.long_text
    ) THEN
    RAISE EXCEPTION 'a policy can approve an answer only from a grounded Gate draft'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
