-- Confirmed local input; this is not an approval to send an application.
CREATE TABLE application_answer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position bigserial NOT NULL UNIQUE,
  candidate_id uuid NOT NULL REFERENCES candidate(id),
  application_id uuid NOT NULL,
  field_name text NOT NULL CHECK (char_length(field_name) BETWEEN 1 AND 200),
  canonical_id text NOT NULL CHECK (canonical_id ~ '^field-[0-9a-f]{16}$'),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 1000),
  answer_text text NOT NULL CHECK (char_length(answer_text) BETWEEN 1 AND 5000),
  source_request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (application_id, candidate_id) REFERENCES application(id, candidate_id),
  FOREIGN KEY (source_request_id, candidate_id) REFERENCES approval_request(id, candidate_id)
);
--> statement-breakpoint
CREATE INDEX application_answer_lookup ON application_answer(candidate_id, application_id, field_name, position DESC);
--> statement-breakpoint
CREATE TRIGGER application_answer_no_change BEFORE UPDATE OR DELETE ON application_answer
FOR EACH ROW EXECUTE FUNCTION answer_bank_reject_change();
--> statement-breakpoint
CREATE TRIGGER application_answer_no_truncate BEFORE TRUNCATE ON application_answer
FOR EACH STATEMENT EXECUTE FUNCTION answer_bank_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
