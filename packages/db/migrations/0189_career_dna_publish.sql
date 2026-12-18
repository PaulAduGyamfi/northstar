CREATE TABLE "career_dna_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"token_sha256" text NOT NULL,
	"report_version" integer NOT NULL,
	"choices" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"content_sha256" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "career_dna_link_id_candidate_unique" UNIQUE("id","candidate_id"),
	CONSTRAINT "career_dna_link_token_unique" UNIQUE("token_sha256"),
	CONSTRAINT "career_dna_link_decision_unique" UNIQUE("decision_id"),
	CONSTRAINT "career_dna_link_token_shape" CHECK ("career_dna_link"."token_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "career_dna_link_sha256_shape" CHECK ("career_dna_link"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "career_dna_link_version_positive" CHECK ("career_dna_link"."report_version" >= 1),
	CONSTRAINT "career_dna_link_revoke_pair" CHECK (("career_dna_link"."revoked_at" is null) = ("career_dna_link"."revoke_reason" is null)),
	CONSTRAINT "career_dna_link_revoke_reason_valid" CHECK ("career_dna_link"."revoke_reason" is null or "career_dna_link"."revoke_reason" in ('by_you', 'replaced', 'feature_off'))
);
--> statement-breakpoint
CREATE TABLE "career_dna_link_views" (
	"link_id" uuid PRIMARY KEY NOT NULL,
	"candidate_id" uuid NOT NULL,
	"views" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "career_dna_link_views_nonnegative" CHECK ("career_dna_link_views"."views" >= 0)
);
--> statement-breakpoint
CREATE TABLE "career_dna_publish_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"request_kind" text DEFAULT 'career_dna_publish' NOT NULL,
	"report_id" uuid NOT NULL,
	"report_version" integer NOT NULL,
	"choices" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"content_sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "career_dna_publish_request_unique" UNIQUE("request_id"),
	CONSTRAINT "career_dna_publish_request_hash_unique" UNIQUE("request_id","content_sha256"),
	CONSTRAINT "career_dna_publish_request_kind" CHECK ("career_dna_publish_request"."request_kind" = 'career_dna_publish'),
	CONSTRAINT "career_dna_publish_request_sha256_shape" CHECK ("career_dna_publish_request"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "career_dna_publish_request_version_positive" CHECK ("career_dna_publish_request"."report_version" >= 1),
	CONSTRAINT "career_dna_publish_request_json_shape" CHECK (jsonb_typeof("career_dna_publish_request"."view") = 'object' and jsonb_typeof("career_dna_publish_request"."choices") = 'object')
);
--> statement-breakpoint
ALTER TABLE "approval_request" DROP CONSTRAINT "approval_request_kind_valid";--> statement-breakpoint
ALTER TABLE "kill_switch" DROP CONSTRAINT "kill_switch_subsystem_valid";--> statement-breakpoint
ALTER TABLE "feature_setting" DROP CONSTRAINT "feature_setting_key_known";--> statement-breakpoint
ALTER TABLE "career_dna_link" ADD CONSTRAINT "career_dna_link_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_link" ADD CONSTRAINT "career_dna_link_decision_same_candidate_fk" FOREIGN KEY ("decision_id","candidate_id") REFERENCES "public"."approval_decision"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_link" ADD CONSTRAINT "career_dna_link_request_hash_fk" FOREIGN KEY ("request_id","content_sha256") REFERENCES "public"."career_dna_publish_request"("request_id","content_sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_link_views" ADD CONSTRAINT "career_dna_link_views_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_link_views" ADD CONSTRAINT "career_dna_link_views_link_same_candidate_fk" FOREIGN KEY ("link_id","candidate_id") REFERENCES "public"."career_dna_link"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_publish_request" ADD CONSTRAINT "career_dna_publish_request_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_dna_publish_request" ADD CONSTRAINT "career_dna_publish_request_same_candidate_fk" FOREIGN KEY ("request_id","candidate_id","request_kind","content_sha256") REFERENCES "public"."approval_request"("id","candidate_id","kind","content_sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "career_dna_link_one_live" ON "career_dna_link" USING btree ("candidate_id") WHERE "career_dna_link"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_kind_valid" CHECK ("approval_request"."kind" in ('application_package', 'answer', 'email_reply', 'outreach', 'profile_fix', 'growth_plan', 'prep_plan', 'vault_reveal', 'career_dna_publish'));--> statement-breakpoint
ALTER TABLE "kill_switch" ADD CONSTRAINT "kill_switch_subsystem_valid" CHECK ("kill_switch"."subsystem" ~ '^(auto_apply|outreach_send|inbox_auto_label|vault|push|google_reads|google_writes|gmail_drafts|calendar_writes|account_create|publish|(source|adapter|agent):[a-z0-9]+([_.-][a-z0-9]+)*)$');--> statement-breakpoint
ALTER TABLE "feature_setting" ADD CONSTRAINT "feature_setting_key_known" CHECK ("feature_setting"."key" IN ('job_pipeline', 'queue_daily_cap', 'apply_browser', 'answer_drafts',
        'recruiter_extract', 'recruiter_replies', 'follow_up_nudges', 'job_embeddings',
        'duplicate_threshold', 'board_poll', 'discovery_seed', 'cover_letters', 'share_card'));
--> statement-breakpoint
-- NS-525 (ADR-0081 item 2): a publish request's stored view is what Paul approves; append-only.
CREATE TRIGGER career_dna_publish_request_no_update_or_delete
  BEFORE UPDATE OR DELETE ON career_dna_publish_request
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER career_dna_publish_request_no_truncate
  BEFORE TRUNCATE ON career_dna_publish_request
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
-- The pinned report is the candidate's own, at exactly that version. A trigger, not a foreign key:
-- a foreign key would turn career_dna_report's TRUNCATE refusal into a different error.
CREATE FUNCTION career_dna_publish_request_report_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM career_dna_report r
    WHERE r.id = NEW.report_id AND r.candidate_id = NEW.candidate_id
      AND r.version = NEW.report_version
  ) THEN
    RAISE EXCEPTION 'a publish request pins the candidate''s own report at its version'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER career_dna_publish_request_report_check
  BEFORE INSERT ON career_dna_publish_request
  FOR EACH ROW EXECUTE FUNCTION career_dna_publish_request_report_check();
--> statement-breakpoint
-- ADR-0081 item 9: a link's token hash, view, hash, decision and request never change, and once
-- revoked nothing does. The one update is setting revoked_at and its reason. No delete, no truncate.
-- Deliberately not a *_reject_change function: the app must be able to UPDATE (revoke).
CREATE FUNCTION career_dna_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'a Career DNA link is never deleted; revoke it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked Career DNA link never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
    OR NEW.decision_id IS DISTINCT FROM OLD.decision_id
    OR NEW.request_id IS DISTINCT FROM OLD.request_id
    OR NEW.token_sha256 IS DISTINCT FROM OLD.token_sha256
    OR NEW.report_version IS DISTINCT FROM OLD.report_version
    OR NEW.choices IS DISTINCT FROM OLD.choices
    OR NEW.view IS DISTINCT FROM OLD.view
    OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'a Career DNA link can only be revoked'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Revoked now, by the Gate's clock: never a time the caller picks, past or future.
  NEW.revoked_at := northstar_gate_now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER career_dna_link_guard
  BEFORE UPDATE OR DELETE ON career_dna_link
  FOR EACH ROW EXECUTE FUNCTION career_dna_link_guard();
--> statement-breakpoint
CREATE TRIGGER career_dna_link_no_truncate
  BEFORE TRUNCATE ON career_dna_link
  FOR EACH STATEMENT EXECUTE FUNCTION career_dna_link_guard();
--> statement-breakpoint
-- ADR-0081 item 9: only a live approval of exactly this view publishes. The decision is Paul's own
-- approval of a career_dna_publish request (no rule ever approves one: 0138's decision guard
-- refuses a policy decision on this kind) of a request Paul filed himself, past its undo window by the Gate's clock, not undone,
-- the request not withdrawn, and the row's view and candidate are the request's.
CREATE FUNCTION career_dna_link_insert_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  d approval_decision%ROWTYPE;
  r approval_request%ROWTYPE;
  p career_dna_publish_request%ROWTYPE;
BEGIN
  -- Lock the request first: a withdrawal locks it FOR UPDATE (approval_withdrawal_guard), so a
  -- withdrawal and a publish of the same request can't both commit. Later reads see either.
  PERFORM 1 FROM approval_request WHERE id = NEW.request_id FOR SHARE;
  -- And the decision: an undo locks it FOR UPDATE (0037), so an undo and a publish can't both
  -- commit either.
  SELECT * INTO d FROM approval_decision WHERE id = NEW.decision_id FOR SHARE;
  SELECT * INTO r FROM approval_request WHERE id = d.request_id;
  SELECT * INTO p FROM career_dna_publish_request WHERE request_id = NEW.request_id;
  IF d.id IS NULL OR r.id IS NULL OR p.id IS NULL
    OR d.request_id <> NEW.request_id
    OR r.kind <> 'career_dna_publish'
    OR r.actor <> 'user'
    OR d.decision <> 'approved' OR d.decided_by <> 'user'
    OR d.candidate_id <> NEW.candidate_id OR p.candidate_id <> NEW.candidate_id
    OR d.effective_at > northstar_gate_now()
    OR EXISTS (SELECT 1 FROM approval_undo u WHERE u.decision_id = d.id)
    OR EXISTS (SELECT 1 FROM approval_withdrawal w WHERE w.request_id = r.id)
    OR r.content_sha256 <> NEW.content_sha256
    OR p.view <> NEW.view OR p.choices <> NEW.choices
    OR p.report_version <> NEW.report_version
    OR NEW.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'only a live approval of this exact view publishes a Career DNA link'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.published_at := northstar_gate_now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER career_dna_link_insert_check
  BEFORE INSERT ON career_dna_link
  FOR EACH ROW EXECUTE FUNCTION career_dna_link_insert_check();
--> statement-breakpoint
-- ADR-0081 item 8: the counter starts at 0 and only goes up, for its own link; it is state, not
-- history, and never deleted.
CREATE FUNCTION career_dna_link_views_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.views <> 0 THEN
      RAISE EXCEPTION 'a view count starts at 0' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'a view count is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.link_id IS DISTINCT FROM OLD.link_id
    OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
    OR NEW.views < OLD.views THEN
    RAISE EXCEPTION 'a view count only goes up'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER career_dna_link_views_guard
  BEFORE INSERT OR UPDATE OR DELETE ON career_dna_link_views
  FOR EACH ROW EXECUTE FUNCTION career_dna_link_views_guard();
--> statement-breakpoint
CREATE TRIGGER career_dna_link_views_no_truncate
  BEFORE TRUNCATE ON career_dna_link_views
  FOR EACH STATEMENT EXECUTE FUNCTION career_dna_link_views_guard();
--> statement-breakpoint
SELECT northstar_grant_app_role();
