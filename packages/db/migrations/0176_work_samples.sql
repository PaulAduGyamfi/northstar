-- User-selected evidence and immutable removal records. Links are never fetched.
CREATE TABLE growth_work_sample (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidate(id),
  request_id uuid NOT NULL,
  sample jsonb NOT NULL CHECK (jsonb_typeof(sample) = 'object' AND
    sample ?& ARRAY['kind','title','contribution','skills','url'] AND
    jsonb_typeof(sample->'kind') = 'string' AND jsonb_typeof(sample->'title') = 'string' AND
    jsonb_typeof(sample->'contribution') = 'string' AND jsonb_typeof(sample->'skills') = 'array' AND
    sample->>'kind' IN ('portfolio','case_study','writing','sample','commit','pull') AND
    length(trim(sample->>'title')) BETWEEN 1 AND 100 AND
    length(trim(sample->>'contribution')) BETWEEN 1 AND 300 AND
    jsonb_array_length(sample->'skills') <= 8 AND
    ((sample->'url' = 'null'::jsonb AND sample->>'kind' NOT IN ('commit','pull')) OR
     (jsonb_typeof(sample->'url') = 'string' AND length(sample->>'url') <= 500 AND sample->>'url' ~ '^https://[^?#]+$'))),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(candidate_id,request_id),
  UNIQUE(candidate_id,id)
);
--> statement-breakpoint
CREATE TABLE growth_work_sample_removal (
  candidate_id uuid NOT NULL,
  sample_id uuid PRIMARY KEY,
  FOREIGN KEY(candidate_id,sample_id) REFERENCES growth_work_sample(candidate_id,id)
);
--> statement-breakpoint
CREATE TRIGGER work_sample_no_change BEFORE UPDATE OR DELETE ON growth_work_sample
FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER work_sample_no_truncate BEFORE TRUNCATE ON growth_work_sample
FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER sample_removal_no_change BEFORE UPDATE OR DELETE ON growth_work_sample_removal
FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER sample_removal_no_truncate BEFORE TRUNCATE ON growth_work_sample_removal
FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
