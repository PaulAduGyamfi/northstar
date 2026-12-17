# History: evals

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `evals/` (NS-106): the eval harness and CLI. One folder per route arrives with that route
  (`cases.jsonl`, `baseline.json`, `fixtures/`). Real-mail cases go in `evals/**/private/`
  (gitignored). A route's eval only reads the public `cases.jsonl`. CI runs
  `eval --all` (replay only). Since NS-135 also `handwrite-bin` for a new route's hand-written
  fixtures (ADR-0016 item 8), marked `handWritten` until Paul records real ones.
  Since NS-362 (slice 1) the gate also watches cost: `--update-baseline` writes the run's
  `inputTokens`, `outputTokens` and `costUsd` into `baseline.json` (optional fields, so older
  baselines still read), and `compareToBaseline` fails a run whose total tokens or cost rose more
  than `COST_RISE_LIMIT` (25 %) above them, naming which and by how much. A drop never fails, an
  unknown cost is never failed on cost, and a baseline without them is gated on passes only, so
  each route's cost gate starts at its next re-baseline. Re-baseline with `--record
  --update-baseline`, so the baseline's cost comes from the same run as the fixtures CI replays (a
  separate live run can differ in cache use alone). A route still on hand-written fixtures (zero
  tokens) always replays under its baseline, so its cost gate waits for real recordings.
  Since NS-238 item 4 (#266, REC-001) also one private measure: `eval agreement recruiter-grade`
  (`src/agreement.ts`) reads Paul's own A–F letters on real recruiter mail from
  `evals/recruiter-extract/private/labels.jsonl` (one `{ id, email, label }` a line) and his
  preferences from `private/preferences.json` (field → text, each through `applyPreference`). It
  reads each email's facts with `recruiter-extract` and `extractRecruiterFacts`, grades them with
  `gradeRecruiterMessage` and no learned weights, and prints ids and letters only, never an email's
  text. The run passes only at 50 labels or more with 85 % or more within one letter
  (`letterAgreement`: A=4 … F=0; an email it couldn't grade counts against it). Replay comes from
  `private/fixtures` by default; `--record` and `--live` cost money and are Paul's only. It is never
  part of `--all`.
  Since NS-284 (#469, the agent part of NS-129 slice 4) also the duplicate threshold's measurement:
  `eval dupes` (`src/dupes.ts`) reads a labelled synthetic set of 50 job pairs
  (`evals/job-embed/pairs.jsonl`: invented companies; reworded copies of the same role, near misses
  at the same company or with the same title, unrelated roles). It reports how many duplicates
  `findDuplicate`'s content rule (the shingle rule) catches and how many it wrongly pairs, and, once
  vectors are recorded, the same for each cosine threshold from 0.50 to 0.99. `--record` (Paul only,
  a fraction of a cent, `OPENAI_API_KEY`) embeds each pair job's `embeddingText` (now exported by
  `@northstar/sources`) once through `createEmbedClient` and writes
  `evals/job-embed/fixtures/vectors.json` once, keyed by each text's SHA-256 and stamped with the
  model and size. Replay prints two tables: every pair, then only the pairs the shingle rule kept
  apart, which is what the threshold decides (the rule merges its matches at ingest). Once vectors
  are committed, an edited pair needs `--record` again: a text with no vector fails `--all` by the
  pair's id. `--record` runs with no stored switch, breaker or spend cap, like the route evals.
  Replay is free; with no vectors it says so and passes. `--all` replays it as a report, never a
  gate, until Paul picks `JOB_DUPLICATE_THRESHOLD` from it.
