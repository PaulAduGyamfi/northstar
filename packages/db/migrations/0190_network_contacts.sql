CREATE TABLE "network_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"company" text,
	"company_key" text,
	"title" text,
	"connected_on" date,
	"email_domain" text,
	CONSTRAINT "network_contact_has_match" CHECK ("network_contact"."company_key" IS NOT NULL OR "network_contact"."email_domain" IS NOT NULL),
	CONSTRAINT "network_contact_lengths" CHECK (length("network_contact"."first_name") <= 200 AND length("network_contact"."last_name") <= 200 AND coalesce(length("network_contact"."company"), 0) <= 200 AND coalesce(length("network_contact"."title"), 0) <= 200),
	CONSTRAINT "network_contact_named" CHECK ("network_contact"."first_name" <> '' OR "network_contact"."last_name" <> ''),
	CONSTRAINT "network_contact_email_domain_shape" CHECK ("network_contact"."email_domain" IS NULL OR (length("network_contact"."email_domain") BETWEEN 3 AND 253 AND "network_contact"."email_domain" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'))
);
--> statement-breakpoint
CREATE TABLE "network_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sha256" text NOT NULL,
	"skipped" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "network_import_kind_unique" UNIQUE("candidate_id","kind"),
	CONSTRAINT "network_import_id_candidate_unique" UNIQUE("id","candidate_id"),
	CONSTRAINT "network_import_kind_valid" CHECK ("network_import"."kind" in ('linkedin', 'contacts')),
	CONSTRAINT "network_import_sha256_shape" CHECK ("network_import"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "network_import_skipped_valid" CHECK ("network_import"."skipped" >= 0)
);
--> statement-breakpoint
ALTER TABLE "network_contact" ADD CONSTRAINT "network_contact_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_contact" ADD CONSTRAINT "network_contact_import_same_candidate_fk" FOREIGN KEY ("import_id","candidate_id") REFERENCES "public"."network_import"("id","candidate_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_import" ADD CONSTRAINT "network_import_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "network_contact_company_key_idx" ON "network_contact" USING btree ("candidate_id","company_key");--> statement-breakpoint
CREATE INDEX "network_contact_email_domain_idx" ON "network_contact" USING btree ("candidate_id","email_domain");--> statement-breakpoint
-- The people Paul knows (NS-531, ADR-0082) are other people's data: insert and delete are the only
-- writes, so forgetting someone really removes them. The function is deliberately not
-- `*_reject_change`, so the app role keeps DELETE (northstar_grant_app_role).
CREATE FUNCTION network_refuse_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is never updated: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER network_import_no_update
  BEFORE UPDATE ON network_import
  FOR EACH ROW EXECUTE FUNCTION network_refuse_update();
--> statement-breakpoint
CREATE TRIGGER network_import_no_truncate
  BEFORE TRUNCATE ON network_import
  FOR EACH STATEMENT EXECUTE FUNCTION network_refuse_update();
--> statement-breakpoint
CREATE TRIGGER network_contact_no_update
  BEFORE UPDATE ON network_contact
  FOR EACH ROW EXECUTE FUNCTION network_refuse_update();
--> statement-breakpoint
CREATE TRIGGER network_contact_no_truncate
  BEFORE TRUNCATE ON network_contact
  FOR EACH STATEMENT EXECUTE FUNCTION network_refuse_update();
--> statement-breakpoint
SELECT northstar_grant_app_role();
