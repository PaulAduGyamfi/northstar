# NS-191: The job-match model helps every scoring pass

Issue: #158 (parent #65). Requirements: MAT-001, MAT-002. ADRs: ADR-0004 (no fabrication),
ADR-0021 (spend cap), ADR-0016 (autonomous lane).

## Why

Plain-code scoring matches a requirement only when it names a technology the resume names.
NS-138's `job-match` route proposes an atom and a verbatim quote for what the rules left unmatched.
`checkJobMatches` keeps only quotes that are really in Paul's atoms. Paul's word on #842 ("Turn
them all on by default") and the orchestrator's hand-off (no new setting, no migration) say turn it
on, paused by the switch that already exists.

## Behavior

- Every scoring pass passes `scorePending` an `assist` (`assistFor` and `jobMatchAssist`,
  `packages/sources/src/fit/assist.ts`), but only when a real Claude key is set (`hasClaudeKey`,
  the setup check's rule). That covers:
  - the worker's board poll;
  - the `jobs` command;
  - the API's captures and preference changes.
- Each pass asks at most `MAX_ASSISTS_PER_PASS` (20) jobs, freshest first. A job past that keeps its
  rules score.
- The calls go through each caller's gateway:
  - the `agent:job-match` switch, which is Paul's pause on Status;
  - the `anthropic` breaker;
  - the spend cap.

  A held-back or failed ask keeps the rules score. In the worker, `claudeGateways` gives one
  gateway per candidate, shared with answer drafts.
- `readPackageInputs` gives `fit: null` when the newest score is `rules_model`. So no send rule's
  fit floor counts a model-helped score, and Paul approves that package himself.

## Acceptance criteria

- With a key, the worker's scoring pass asks the model about the unmatched requirements. A failed
  ask stores the rules score.
- With `agent:job-match` off, or without a key, nothing is asked and the job is still scored.
- A pass asks at most its limit, and the next pass starts fresh.
- `readPackageInputs` gives the score for a `rules` score and null for a newer `rules_model` one.

## Failure modes

- The model, its breaker or the spend cap is down: the rules score is stored, as before.
- A job scored by the rules alone isn't revisited until it, the preferences or the resume change
  (the issue's second security note): accepted.
- A model-helped score can put a job in the queue band. That only queues work for Paul's approval:
  every package still waits for him unless a rule passes on a rules-only score.

## Observability

`fit.score`'s span already counts `fit.assisted` and `fit.assist_failed` whenever an assist is
passed. Each call is an `llm.call` span and an `llm_spend` row under route `job-match`.

## Out of scope

- Recording real fixtures and the live baseline (Paul's step 1).
- A command to re-score jobs that were scored by the rules alone.
- Requirements for board postings: those come only from a link's JSON-LD or `job-extract`.

## Open questions

None. The setting and migration from the first draft were dropped, per the orchestrator.
