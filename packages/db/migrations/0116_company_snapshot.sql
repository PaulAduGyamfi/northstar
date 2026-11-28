CREATE TABLE "company_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"about" jsonb NOT NULL,
	"roles" jsonb NOT NULL,
	"stack" jsonb NOT NULL,
	"site_url" text,
	"site_text_sha256" text,
	"content_sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_snapshot_version_once" UNIQUE("candidate_id","company_id","version"),
	CONSTRAINT "company_snapshot_version_positive" CHECK ("company_snapshot"."version" >= 1),
	CONSTRAINT "company_snapshot_sha256_shape" CHECK ("company_snapshot"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "company_snapshot_site_shape" CHECK (("company_snapshot"."site_url" is null and "company_snapshot"."site_text_sha256" is null) or ("company_snapshot"."site_url" is not null and "company_snapshot"."site_text_sha256" is not null and "company_snapshot"."site_url" ~ '^https://[^[:space:]]+$' and char_length("company_snapshot"."site_url") <= 300 and "company_snapshot"."site_text_sha256" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "company_snapshot_lines_shape" CHECK (jsonb_typeof("company_snapshot"."about") = 'array' and jsonb_array_length("company_snapshot"."about") <= 2 and jsonb_typeof("company_snapshot"."roles") = 'array' and jsonb_array_length("company_snapshot"."roles") <= 10 and jsonb_typeof("company_snapshot"."stack") = 'array' and jsonb_array_length("company_snapshot"."stack") <= 15)
);
--> statement-breakpoint
ALTER TABLE "company_snapshot" ADD CONSTRAINT "company_snapshot_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_snapshot" ADD CONSTRAINT "company_snapshot_company_same_candidate_fk" FOREIGN KEY ("company_id","candidate_id") REFERENCES "public"."company"("id","candidate_id") ON DELETE no action ON UPDATE no action;
