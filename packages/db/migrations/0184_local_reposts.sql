-- Prior rows all have the same embedding model. Keep each pair unique across
-- detectors, so switching on embeddings cannot revive an earlier dismissal.
ALTER TABLE job_duplicate_suggestion
DROP CONSTRAINT job_duplicate_suggestion_pair_unique,
DROP CONSTRAINT job_duplicate_suggestion_model_valid,
ADD CONSTRAINT job_duplicate_suggestion_pair_unique UNIQUE (candidate_id,job_a,job_b),
ADD CONSTRAINT job_duplicate_suggestion_model_valid CHECK (model IN ('text-embedding-3-small','local-repost-v1'));
