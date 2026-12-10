-- Paul's "Not the same job" (NS-284, #469 item 3): one dismissal per duplicate suggestion.
CREATE TABLE "job_duplicate_dismissal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"suggestion_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_duplicate_dismissal_suggestion_unique" UNIQUE("suggestion_id")
);
--> statement-breakpoint
ALTER TABLE "job_duplicate_dismissal" ADD CONSTRAINT "job_duplicate_dismissal_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- A dismissal names a suggestion of its own candidate. Checked here, not by a foreign key: a key
-- to job_duplicate_suggestion would make TRUNCATE on it fail on the key before its own refusal.
CREATE FUNCTION job_duplicate_dismissal_check() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM job_duplicate_suggestion s
    WHERE s.id = NEW.suggestion_id AND s.candidate_id = NEW.candidate_id
  ) THEN
    RAISE EXCEPTION 'job_duplicate_dismissal: not one of the candidate''s suggestions'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER job_duplicate_dismissal_suggestion_check
  BEFORE INSERT ON job_duplicate_dismissal
  FOR EACH ROW EXECUTE FUNCTION job_duplicate_dismissal_check();
--> statement-breakpoint
-- Append-only (NS-284): the Gate's shared reject function (migration 0016), then the app role's
-- grants by the NS-212 rule (migration 0065).
CREATE TRIGGER job_duplicate_dismissal_no_update_or_delete
  BEFORE UPDATE OR DELETE ON job_duplicate_dismissal
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER job_duplicate_dismissal_no_truncate
  BEFORE TRUNCATE ON job_duplicate_dismissal
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
