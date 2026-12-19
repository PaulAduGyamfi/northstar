CREATE TABLE "outreach_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"request_kind" text DEFAULT 'outreach' NOT NULL,
	"target_id" uuid NOT NULL,
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"cites" jsonb NOT NULL,
	"content_sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outreach_draft_request_unique" UNIQUE("request_id"),
	CONSTRAINT "outreach_draft_request_kind" CHECK ("outreach_draft"."request_kind" = 'outreach'),
	CONSTRAINT "outreach_draft_sha256_shape" CHECK ("outreach_draft"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "outreach_draft_to_shape" CHECK (char_length("outreach_draft"."to_address") between 3 and 254 and "outreach_draft"."to_address" ~ '^[a-z0-9._%+''-]{1,64}@[a-z0-9-]+([.][a-z0-9-]+)+$'),
	CONSTRAINT "outreach_draft_text_shape" CHECK (char_length("outreach_draft"."subject") between 1 and 120 and char_length("outreach_draft"."body") between 1 and 2000 and ("outreach_draft"."subject" || "outreach_draft"."body") !~ '[[:cntrl:]]'),
	CONSTRAINT "outreach_draft_cites_shape" CHECK (jsonb_typeof("outreach_draft"."cites") = 'array')
);
--> statement-breakpoint
CREATE TABLE "outreach_target" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"contact_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"role" text NOT NULL,
	"known_from" text NOT NULL,
	"email" text NOT NULL,
	"email_status" text NOT NULL,
	"email_source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opted_out_at" timestamp with time zone,
	CONSTRAINT "outreach_target_id_candidate_unique" UNIQUE("id","candidate_id"),
	CONSTRAINT "outreach_target_application_email_unique" UNIQUE("application_id","email"),
	CONSTRAINT "outreach_target_role_valid" CHECK ("outreach_target"."role" in ('hiring_manager', 'recruiter', 'team_engineer', 'connection')),
	CONSTRAINT "outreach_target_known_from_valid" CHECK ("outreach_target"."known_from" in ('linkedin', 'contacts', 'none')),
	CONSTRAINT "outreach_target_email_status_valid" CHECK (("outreach_target"."email_status" = 'pattern_guess' and "outreach_target"."email_source" = 'pattern') or ("outreach_target"."email_status" = 'verified' and "outreach_target"."email_source" in ('paul', 'company_mail'))),
	CONSTRAINT "outreach_target_email_shape" CHECK (char_length("outreach_target"."email") between 3 and 254 and "outreach_target"."email" ~ '^[a-z0-9._%+''-]{1,64}@[a-z0-9-]+([.][a-z0-9-]+)+$'),
	CONSTRAINT "outreach_target_names" CHECK (char_length("outreach_target"."first_name") <= 200 and char_length("outreach_target"."last_name") <= 200 and ("outreach_target"."first_name" <> '' or "outreach_target"."last_name" <> '') and ("outreach_target"."first_name" || "outreach_target"."last_name") !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "outreach_draft" ADD CONSTRAINT "outreach_draft_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_draft" ADD CONSTRAINT "outreach_draft_request_same_candidate_fk" FOREIGN KEY ("request_id","candidate_id","request_kind","content_sha256") REFERENCES "public"."approval_request"("id","candidate_id","kind","content_sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_draft" ADD CONSTRAINT "outreach_draft_target_same_candidate_fk" FOREIGN KEY ("target_id","candidate_id") REFERENCES "public"."outreach_target"("id","candidate_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_target" ADD CONSTRAINT "outreach_target_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_target" ADD CONSTRAINT "outreach_target_contact_id_network_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."network_contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_target" ADD CONSTRAINT "outreach_target_application_same_candidate_fk" FOREIGN KEY ("application_id","candidate_id") REFERENCES "public"."application"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outreach_draft_candidate_created_idx" ON "outreach_draft" USING btree ("candidate_id","created_at");--> statement-breakpoint
CREATE INDEX "outreach_target_candidate_idx" ON "outreach_target" USING btree ("candidate_id","application_id");--> statement-breakpoint
-- Outreach targets and notes (NS-538, ADR-0085) are other people's data: insert and delete are
-- their writes, so Forget really removes them. A target's only allowed updates are the one-way
-- opt-out (opted_out_at from null to a time, nothing else changed: an opted-out person never gets
-- another note) and a newer list import unlinking it (contact_id to null, nothing else changed).
-- The functions are deliberately not `*_reject_change`, so the app role keeps DELETE
-- (northstar_grant_app_role).
CREATE FUNCTION outreach_target_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  -- The one-way opt-out, nothing else changed.
  IF TG_OP = 'UPDATE'
    AND OLD.opted_out_at IS NULL
    AND NEW.opted_out_at IS NOT NULL
    AND (to_jsonb(NEW) - 'opted_out_at') = (to_jsonb(OLD) - 'opted_out_at') THEN
    RETURN NEW;
  END IF;
  -- A newer import of Paul's list unlinking the person (ON DELETE SET NULL), nothing else changed.
  IF TG_OP = 'UPDATE'
    AND OLD.contact_id IS NOT NULL
    AND NEW.contact_id IS NULL
    AND (to_jsonb(NEW) - 'contact_id') = (to_jsonb(OLD) - 'contact_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'outreach_target is never changed but to opt out: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outreach_target_no_update
  BEFORE UPDATE ON outreach_target
  FOR EACH ROW EXECUTE FUNCTION outreach_target_guard();
--> statement-breakpoint
CREATE TRIGGER outreach_target_no_truncate
  BEFORE TRUNCATE ON outreach_target
  FOR EACH STATEMENT EXECUTE FUNCTION outreach_target_guard();
--> statement-breakpoint
CREATE FUNCTION outreach_draft_refuse_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'outreach_draft is never updated: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outreach_draft_no_update
  BEFORE UPDATE ON outreach_draft
  FOR EACH ROW EXECUTE FUNCTION outreach_draft_refuse_update();
--> statement-breakpoint
CREATE TRIGGER outreach_draft_no_truncate
  BEFORE TRUNCATE ON outreach_draft
  FOR EACH STATEMENT EXECUTE FUNCTION outreach_draft_refuse_update();
--> statement-breakpoint
SELECT northstar_grant_app_role();
