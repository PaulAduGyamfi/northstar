# NS-284 (agent part): A labelled pair set and a harness for the duplicate threshold

Status: done
Requirements: SRC-006 · Issue #469 (parent #52), slice 4 of NS-129 (`specs/NS-129/spec.md`)
Rules that apply: ADR-0033 (Proposed), ADR-0013, `.claude/rules/llm.md`, `.claude/rules/tests.md`

## Why
Job embeddings stay off because `JOB_DUPLICATE_THRESHOLD` has no default. Paul picks it from a
measurement: how many real duplicates each threshold catches, and how many different jobs it
wrongly pairs. This slice builds everything except the one paid recording, which is his.

## Behavior
- **The pair set.** `evals/job-embed/pairs.jsonl` holds about 48 synthetic pairs: invented
  companies and `example.com`. Each pair is two jobs with a title, company, location, description
  and requirements, marked `duplicate` or `different`. It mixes three kinds:
  - reworded duplicates, in four kinds:
    - reordered requirements with a longer place name (the place isn't embedded, so this tests the
      shingle rule only);
    - another source's title with a line dropped;
    - a recruiter's rewording;
    - an aggregator's copy with a legal suffix;
  - near misses: the same company with another level or team, or the same title at another
    company;
  - unrelated roles.
- **The command.** `pnpm --filter evals eval dupes [--record]`.
  - `--record` (Paul only; costs a fraction of a cent) embeds each pair job's `embeddingText`
    once through `createEmbedClient`, the product's own client, in batches of 64 at most.
  - It saves the vectors in `evals/job-embed/fixtures/vectors.json`, keyed by each text's SHA-256
    and stamped with the model and dimensions.
- **Replay** (the default, free and offline) reads those vectors and reports:
  - each pair kind's count;
  - for each threshold from 0.50 to 0.99 in steps of 0.01: duplicates caught, different jobs
    wrongly paired, precision and recall (cosine similarity ≥ threshold counts as a pair, as
    `findSimilarJobs` stores one), first over every pair, then over only the pairs the shingle rule
    kept apart. The shingle rule merges its matches at ingest, so the second table is the one the
    threshold decides;
  - what `findDuplicate`'s content rule (the shingle rule, plain code) catches on the same pairs,
    so the gain over plain code is visible.
- **Not yet recorded.** With no vectors file it says so, prints only the shingle rule's line, and
  passes.
- **Vectors that don't fit.** A file whose model or size doesn't match the client, or that lacks a
  pair's text, fails, naming the pair id.
- **CI.** `eval --all` also replays it. It is a report, not a gate, until Paul picks a threshold.
- **No new embedding code.** It reuses `createEmbedClient`. In the `evals` command it runs with a
  guard that allows the call and records nothing, and no spend cap, like the route evals. The key
  comes from `OPENAI_API_KEY`, read only by `bin.ts`.

## Acceptance criteria
- [x] The pair set parses, has at least 40 pairs with both labels and all three kinds, and every
  job's `embeddingText` is non-null (a test).
- [x] `cosine` and the threshold table are right on hand-made vectors (unit tests).
- [x] The shingle rule's line equals `findDuplicate`'s own answer on each pair (a test).
- [x] `--record` with a fake client embeds each unique text once, then replay is offline and
  makes no call (a cli test).
- [x] Missing vectors say "not recorded yet" and pass. A wrong model or size, or a missing text,
  fails by pair id (cli tests).
- [x] `eval --all` runs it and still passes with no vectors.

## Failure modes
- No `OPENAI_API_KEY` with `--record`: one line naming the setting, exit 1, nothing written.
- An API error while recording: its class, exit 1, and no partial vectors file (it is written
  once, at the end).

## Out of scope
- Item 3 (dismissing a suggestion): below, in its own slice.
- Choosing the threshold and turning embeddings on: Paul's.

## Item 3: "Not the same job" (#469)

Paul says two saved jobs that embeddings suggested as one aren't the same job, and the pair
leaves the list for good. Nothing is merged, edited or deleted.

- `packages/db` (one migration, `job_duplicate_dismissal`): one row per suggestion Paul dismissed,
  append-only (`approval_reject_change`). An insert trigger checks the suggestion is the row's
  candidate's own. It isn't a foreign key: a key to the append-only suggestion table would make
  its TRUNCATE fail on the key before its own refusal, which an existing test pins.
  `dismissDuplicateSuggestion` stores one dismissal with a `job.duplicate_dismissed` event by
  `user` (ids only, a fixed-word reason). A second dismissal of the same pair stores nothing
  (`already`), and another candidate's or a malformed id is `NotFound`.
  `listDuplicateSuggestions` leaves dismissed pairs out. A pair is never suggested twice anyway
  (the suggestion's unique key).
- `jobs dupes dismiss <job-id> <job-id>`: the pair as `jobs dupes` lists it, either way round. The
  list's own lines are unchanged.
- The API's `GET /jobs/duplicates` (titles and companies through `postingText`, how alike as a
  whole percent) and `POST /jobs/duplicates/dismiss` (session only, `apps/api/src/duplicates.ts`).
- Jobs shows "These look like the same job" (`apps/web/src/duplicates.ts`), read apart so it
  fails alone, with "Not the same job" on each pair (`app/jobs/not-same-button.tsx`).

Done when a dismissed pair no longer shows in `jobs dupes` or on Jobs, a second dismissal stores
nothing, another candidate's suggestion is refused in code and by the table, and `checks` is green.

