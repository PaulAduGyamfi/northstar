# A local suggestion path for reposts

Accepted (agent, under ADR-0016). NS-458, #1119.

Keep the ingest rule for automatic merges unchanged. With a bounded local comparison, require
compatible employer, role, seniority and location plus overlap in both requirements and job
description. Suppress ambiguous outcomes. Record the source as local-repost-v1 so reports can
distinguish these suggestions from embeddings.

Both paths use one unique candidate-scoped pair. The first suggestion owns its history and
later attempts cannot undo a dismissal. Users can link and skip a copy without deleting its
history. The cost of this conservative approach is lower recall for sparse or ambiguous jobs.
