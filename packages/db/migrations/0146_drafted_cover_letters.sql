CREATE TABLE "cover_letter" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"pdf_sha256" text NOT NULL,
	"draft" jsonb NOT NULL,
	"letter_text" text NOT NULL,
	"evidence_ids" jsonb NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cover_letter_application_unique" UNIQUE("candidate_id","application_id"),
	CONSTRAINT "cover_letter_sha256_shape" CHECK ("cover_letter"."pdf_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "cover_letter_text_shape" CHECK (char_length("cover_letter"."letter_text") between 1 and 20000 and "cover_letter"."letter_text" !~ '[\x01-\x09\x0b-\x1f\x7f]'),
	CONSTRAINT "cover_letter_json_shape" CHECK (jsonb_typeof("cover_letter"."draft") = 'object' and jsonb_typeof("cover_letter"."evidence_ids") = 'array'),
	CONSTRAINT "cover_letter_prompt_shape" CHECK ("cover_letter"."prompt_version" ~ '^v[0-9]{1,4}$')
);
--> statement-breakpoint
ALTER TABLE "cover_letter" ADD CONSTRAINT "cover_letter_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cover_letter" ADD CONSTRAINT "cover_letter_application_same_candidate_fk" FOREIGN KEY ("application_id","candidate_id") REFERENCES "public"."application"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cover_letter" ADD CONSTRAINT "cover_letter_pdf_same_candidate_fk" FOREIGN KEY ("candidate_id","pdf_sha256") REFERENCES "public"."stored_file"("candidate_id","sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Drafted cover letters are append-only (NS-390 slice 3, ADR-0012): a stored letter is never
-- edited; Paul turns a package down instead. Reuses the Approval Gate's reject function
-- (migration 0016), then grants the app role by the NS-212 rule (migration 0065).
CREATE TRIGGER cover_letter_no_update_or_delete
  BEFORE UPDATE OR DELETE ON cover_letter
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER cover_letter_no_truncate
  BEFORE TRUNCATE ON cover_letter
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
