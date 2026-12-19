CREATE TABLE "profile_footprint" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "profile_footprint_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"candidate_id" uuid NOT NULL,
	"site" text NOT NULL,
	"status" text NOT NULL,
	"link" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_footprint_site_valid" CHECK ("profile_footprint"."site" IN ('linkedin', 'github', 'personal_site', 'wellfound', 'welcome_to_the_jungle', 'built_in', 'dice', 'indeed', 'work_at_a_startup', 'glassdoor', 'stack_overflow', 'levels_fyi', 'credly', 'blog', 'social', 'link_page')),
	CONSTRAINT "profile_footprint_status_valid" CHECK ("profile_footprint"."status" IN ('missing', 'exists', 'optimized')),
	CONSTRAINT "profile_footprint_link_shape" CHECK (("profile_footprint"."status" = 'missing' AND "profile_footprint"."link" IS NULL) OR ("profile_footprint"."status" <> 'missing' AND "profile_footprint"."link" IS NOT NULL AND char_length("profile_footprint"."link") BETWEEN 9 AND 500 AND "profile_footprint"."link" LIKE 'https://%' AND "profile_footprint"."link" !~ '[[:cntrl:][:space:]]'))
);
--> statement-breakpoint
ALTER TABLE "profile_footprint" ADD CONSTRAINT "profile_footprint_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_footprint_candidate_site_idx" ON "profile_footprint" USING btree ("candidate_id","site","position");--> statement-breakpoint
-- The footprint checklist is append-only (NS-555, ADR-0012): a change is a new row, never an
-- edit. Reuses the Approval Gate's reject function (migration 0016), then grants the app role by
-- the NS-212 rule (migration 0065).
CREATE TRIGGER profile_footprint_no_update_or_delete
  BEFORE UPDATE OR DELETE ON profile_footprint
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_footprint_no_truncate
  BEFORE TRUNCATE ON profile_footprint
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
