-- Confirming a match preserves both records and existing duplicate queue protection.
CREATE TABLE job_duplicate_confirmation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL CONSTRAINT job_duplicate_confirmation_candidate_id_candidate_id_fk REFERENCES candidate(id),
  suggestion_id uuid NOT NULL CONSTRAINT job_duplicate_confirmation_suggestion_id_unique UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Serialize both decisions on the same suggestion, including direct SQL writers.
CREATE OR REPLACE FUNCTION job_duplicate_dismissal_check() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM job_duplicate_suggestion s
    WHERE s.id = NEW.suggestion_id AND s.candidate_id = NEW.candidate_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'duplicate resolution: suggestion not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_TABLE_NAME = 'job_duplicate_dismissal' THEN
    IF EXISTS (SELECT 1 FROM job_duplicate_confirmation WHERE suggestion_id = NEW.suggestion_id) THEN
      RAISE EXCEPTION 'duplicate resolution: already confirmed' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM job_duplicate_dismissal WHERE suggestion_id = NEW.suggestion_id) THEN
      RAISE EXCEPTION 'duplicate resolution: already dismissed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER job_duplicate_confirmation_check BEFORE INSERT ON job_duplicate_confirmation
FOR EACH ROW EXECUTE FUNCTION job_duplicate_dismissal_check();
--> statement-breakpoint
CREATE TRIGGER job_duplicate_confirmation_no_change BEFORE UPDATE OR DELETE ON job_duplicate_confirmation
FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER job_duplicate_confirmation_no_truncate BEFORE TRUNCATE ON job_duplicate_confirmation
FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
