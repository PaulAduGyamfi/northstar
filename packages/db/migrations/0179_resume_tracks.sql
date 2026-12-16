ALTER TABLE "profile_source" ADD COLUMN "track_name" text;
--> statement-breakpoint
ALTER TABLE growth_work_sample DROP CONSTRAINT growth_work_sample_sample_check,
  ADD CONSTRAINT growth_work_sample_sample_check CHECK (jsonb_typeof(sample) = 'object' AND
    sample ?& ARRAY['kind','title','contribution','skills','url'] AND
    jsonb_typeof(sample->'kind') = 'string' AND jsonb_typeof(sample->'title') = 'string' AND
    jsonb_typeof(sample->'contribution') = 'string' AND jsonb_typeof(sample->'skills') = 'array' AND
    sample->>'kind' IN ('portfolio','case_study','writing','certification','sample','commit','pull') AND
    length(trim(sample->>'title')) BETWEEN 1 AND 100 AND
    length(trim(sample->>'contribution')) BETWEEN 1 AND 300 AND
    jsonb_array_length(sample->'skills') <= 8 AND
    ((sample->'url' = 'null'::jsonb AND sample->>'kind' NOT IN ('commit','pull')) OR
     (jsonb_typeof(sample->'url') = 'string' AND length(sample->>'url') <= 500 AND sample->>'url' ~ '^https://[^?#]+$')));
