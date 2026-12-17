# History: packages/llm and packages/prompts

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `packages/llm/` (NS-106): the LLM gateway, the only importer of `@anthropic-ai/sdk`. Typed
  routes, structured output, caching order, refusal fallback, call records and the `llm.call`
  span. Plus `untrustedBlock` and the request-keyed replay/recording fixtures (ADR-0013).
  Since NS-129 (#52, slice 1, ADR-0033, Proposed) also the one non-Anthropic model call:
  `createEmbedClient` (`src/embed/`), OpenAI `text-embedding-3-small` at 512 dimensions through
  plain `fetch` to `https://api.openai.com/v1/embeddings` only (no SDK, no redirect, 20 s), behind
  the `agent:job-embed` switch, the `openai` breaker (no answer, a cut-off body, 408, 409, 429 and 5xx count) and the shared
  spend cap (route `job-embed`, priority `low`, its cost in `llm_spend`); its `llm.embed` span holds
  counts, tokens and status, never text or the key. `loadEmbedConfig` reads `JOB_EMBEDDINGS`
  (the loader's own default is off; the setting in effect, `embeddingSettings`, is on by default since NS-398) and `OPENAI_API_KEY` (`.env.app` only). The text sent is only `embeddingText(job)`
  (`packages/sources`: title, company and requirements lines). Since slice 2 (migration 0111)
  vectors and suggestions are stored in `packages/db` (`job-embedding-schema.ts`,
  `job-embedding-write.ts`, append-only): `job_embedding` (`vector(512)`, a new row whenever a job's
  text SHA-256 differs from its newest, so the newest is current; never a zero vector;
  `saveJobEmbedding` for ready jobs only, no event;
  `readEmbeddingHashes`), `findSimilarJobs` (cosine over each other ready, open job's newest
  vector, by pgvector's `<=>`; nothing for a closed job) and `job_duplicate_suggestion` (one per pair, stored in one order;
  `recordDuplicateSuggestion` with `job.duplicate_suggested` by `system`, ids and the similarity,
  feed "Northstar spotted a possible repeat posting"). `suggestDuplicates`
  (`packages/sources`, `dupes.ts`) stores at most 5 per job at a threshold its caller passes.
  Since slice 3 the `jobs` CLI runs `embedPass` (`embed-pass.ts`) after every scoring pass while
  embeddings are on (since NS-319 slice 5 Paul's setting in the app, else `JOB_EMBEDDINGS=on`,
  read at the command's start by `embeddingSettings`, `packages/sources`, `embed-settings.ts`): up to 64 ready, open jobs (freshest first, `readEmbeddableJobs`) whose
  `embeddingText` SHA-256 differs from their newest stored one go out in one request, each vector
  is stored and `suggestDuplicates` runs for each new one at the threshold (Paul's stored
  `duplicate_threshold` since NS-319 slice 5, else `JOB_DUPLICATE_THRESHOLD`; 0.50–0.99, no
  default; `parseDuplicateThreshold`). On in the file without a key or threshold still stops the
  command by name; on only in the app without one prints one line and sends nothing. A held-back or failed request stops
  the pass with one printed line (`embedAfterScore`) and never fails the scoring command; the next
  pass retries. A suggestion step that throws for one job is counted and printed, not retried: a
  job embedded later still finds it, but its pairs with earlier jobs wait until its text changes. `jobs dupes` (`dupes-cli.ts`, `listDuplicateSuggestions`) lists the newest 50
  pairs with both jobs' titles, companies and ids. The API's capture scoring doesn't embed; since NS-355 the worker's board poll does, after its scoring pass. The
  threshold's measurement needs Paul's recordings (slice 4). Since NS-284 item 3 Paul can say a
  pair isn't the same job: append-only `job_duplicate_dismissal` (`dismissDuplicateSuggestion`,
  one per suggestion, an insert trigger keeping it the candidate's own; `job.duplicate_dismissed`
  by `user`, ids only), left out of `listDuplicateSuggestions`, through `jobs dupes dismiss
  <job-id> <job-id>`, the API's `GET /jobs/duplicates` and `POST /jobs/duplicates/dismiss`
  (session only, `apps/api/src/duplicates.ts`) for explicit corrections. Jobs no longer requests a pair review. An embedding never merges a job.

- `packages/prompts/` (NS-110): versioned prompt files (`prompts/<route>/vN.md`), locked by
  hash in `prompts.lock.json`. A test fails if a committed version changes; write `vN+1`.
