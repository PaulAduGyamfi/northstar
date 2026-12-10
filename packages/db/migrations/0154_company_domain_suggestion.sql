CREATE TABLE "company_domain_suggestion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "company_domain_suggestion_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"candidate_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_domain_suggestion_position_unique" UNIQUE("position"),
	CONSTRAINT "company_domain_suggestion_once" UNIQUE("candidate_id","company_id","domain","kind"),
	CONSTRAINT "company_domain_suggestion_domain_shape" CHECK (length("company_domain_suggestion"."domain") BETWEEN 3 AND 253 AND "company_domain_suggestion"."domain" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
	CONSTRAINT "company_domain_suggestion_kind_valid" CHECK ("company_domain_suggestion"."kind" in ('suggested', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "company_domain_suggestion" ADD CONSTRAINT "company_domain_suggestion_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_domain_suggestion" ADD CONSTRAINT "company_domain_suggestion_company_same_candidate_fk" FOREIGN KEY ("company_id","candidate_id") REFERENCES "public"."company"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Suggested company domains and Paul's No are append-only (NS-404, ADR-0012): a change is a new
-- row, never an edit. Reuses the Approval Gate's reject function (migration 0016), then grants the
-- app role by the NS-212 rule (migration 0065).
CREATE TRIGGER company_domain_suggestion_no_update_or_delete
  BEFORE UPDATE OR DELETE ON company_domain_suggestion
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER company_domain_suggestion_no_truncate
  BEFORE TRUNCATE ON company_domain_suggestion
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
