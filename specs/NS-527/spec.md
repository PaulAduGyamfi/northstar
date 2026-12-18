# NS-527: poll the job-data provider for fresh jobs from Paul's preferences

Status: in progress (agent 7, autonomous lane). Parent: #1257. Issue: #1308 (filed as NS-519,
renamed). Blocked by NS-514 (#1288, merged as #1303) and NS-515 (#1289, merged as #1306).
Rules that apply: `docs/job-data-apis-terms.md` (§9.1, §9.4, §9.7, §8.2, §1.4), ADR-0003,
ADR-0007, SRC-012…016 (freshness first), `.claude/rules/worker.md`, `.claude/rules/gateways.md`.

## Why

The job-data provider's client (NS-514) and its storage (NS-515) exist, but nothing calls them.
Paul has saved a key. A worker loop should ask the provider for new jobs that match his stored
preferences and save them where scoring and the queue already pick jobs up.

## Behaviour

1. **Request** (`packages/sources/src/jobdata/query.ts`, `providerQuery`). One `active-ats`
   request a pass, built from Paul's stored preferences (`readPreferences`):
   - `time_frame=24h`: postings the provider found in the last day (freshness first).
   - `limit=100` and `description_format=text`. Plain text only; terms §8.2 warn that raw HTML
     can carry malicious code.
   - `title`: his titles as quoted phrases joined by ` OR ` (the provider's documented syntax),
     at most 10, each cleaned to letters, digits, spaces and `.,'&+#/()-` and at most 80
     characters. With no usable title, no request is sent: never an unfiltered firehose.
   - `location`: his places the same way, but only when his remote kinds don't include remote.
     The provider's only remote filter is an `ai_*` field, which its terms call possibly
     inaccurate, so a remote preference leaves location to scoring. "Remote" or "Anywhere"
     entries are never sent as places.
   - The client's allowlist (`endpoints.ts`) gains `title` and `location` for `active-ats`, each
     matched whole by that quoted-phrase pattern.
2. **Save** (`packages/sources/src/jobdata/pass.ts`, `providerPass`). Each normalized posting is
   mapped to a `ProviderPosting`:
   - provider `fantastic_jobs`, its id and the employer's https link;
   - fields: title, company, places, `remote` only from the posting's own `TELECOMMUTE`,
     `postedAt` and description. No requirements are invented, and no `ai_*` field is used.
   - It is saved through `storeProviderPosting`, which never calls discovery (§9.7). It is
     compared against the jobs read by `readDedupeCandidates` and against the batch so far, so
     a match adds a source and never creates a second job.
   - Counts only come back: asked, saved, merged, unchanged, refused, failed. Any other client
     answer (off, no key, paused, capped, held back, refused, failed) is passed through as a
     code.
3. **Score.** After a pass that saved or merged anything, the same step as the board poll runs:
   `suggestLocalReposts`, then `scorePending`. Saved jobs then reach the existing queue.
4. **Worker loop** (`apps/worker/src/workflows/provider-poll.ts`,
   `src/activities/provider-poll.ts`), on `pipeline` like the board poll:
   - One pass per candidate. It holds the board poll's database lease, so one sourcing pass
     runs at a time per candidate across processes, and two runs can't both pass the client's
     caps. A busy lease retries in 5 minutes.
   - It heartbeats and records a `provider_poll` loop pass for Status.
   - A pass that fails every attempt leaves one `jobs.poll` letter per run.
   - The pass interval is `max(60, ⌈1440 / JOB_DATA_DAILY_REQUESTS⌉)` minutes: every 6 hours at
     the default 4 a day. The client's day and month caps still hold.
   - `ensureLoops` starts it only while `JOB_DATA=on` and a real key is set (`loadJobDataConfig`),
     and `loopsNotStarted` records it `off` otherwise.
5. **Status.**
   - `provider_poll` joins `WORKER_LOOPS`, `LOOP_ACTIVITIES`, the loop table's CHECK (migration
     0187) and the web's `LOOP_NAMES`, worded without naming the provider ("New jobs from more
     companies").
   - Spans and logs carry counts and codes only: never a title, place, URL or key.

## Tests (offline only)

- `query.ts`: titles and places are cleaned, capped, deduplicated and quoted. A remote preference
  drops location. No titles means no query. Every query passes `jobDataUrl`'s allowlist, and a
  quote or other character outside the allowlist can never reach a query.
- `pass.ts`, on the client's synthetic answers (`jobdata/test/answers.ts`) and fake stores:
  - saves new postings and merges a repost of an existing job (no second job);
  - dedupes within one answer;
  - never passes a `discover` port;
  - passes the client's non-job answers through as codes.
- The worker:
  - the activity's setting and busy paths, the lease, and scoring after a save;
  - the workflow in the bundle;
  - `ensureLoops` and `loopsNotStarted` agree;
  - the loop parity tests (domain, db, api, web).

## Acceptance criteria

- No test touches the network. The UI never names the provider.
- `/verify` passes in every touched package.
- reviewer and security-reviewer have no open critical.
