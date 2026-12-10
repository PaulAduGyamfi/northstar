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
- Each pass asks at most `MAX_ASSISTS_PER_PASS` (20) jobs, freshest first (`readScorableJobs`
  reads newest first). A job past that keeps its rules score. A job the rules alone put in the
  queue band is never asked: the help could only raise it, and a helped score never queues.
- The calls go through each caller's gateway:
  - the `agent:job-match` switch, which is Paul's pause on Status;
  - the `anthropic` breaker;
  - the spend cap.

  A held-back or failed ask keeps the rules score. In the worker, `draftingGateways` (the helper
  answer drafts use too) gives one gateway per candidate.
- `readPackageInputs` gives `fit: null` when the newest score is `rules_model`. So no send rule's
  fit floor counts a model-helped score, and Paul approves that package himself.
- `readQueuePass` queues a job only when its newest score is a `rules` score in the queue band. A
  posting can steer the model's reading, so a helped score never spends a queue slot, a tailoring,
  a browser visit or answer drafts by itself. Paul can still queue the job himself.

## Acceptance criteria

- With a key, the worker's scoring pass asks the model about the unmatched requirements. A failed
  ask stores the rules score.
- With `agent:job-match` off, or without a key, nothing is asked and the job is still scored.
- A pass asks at most its limit, and the next pass starts fresh.
- `readPackageInputs` gives the score for a `rules` score and null for a newer `rules_model` one.
- `readQueueCandidates` leaves out a job whose newest queue-band score is `rules_model`.
- A job the rules alone put in the queue band is never asked about.
- `readScorableJobs` reads the newest job first.

## Failure modes

- The model, its breaker or the spend cap is down: the rules score is stored, as before.
- A job scored by the rules alone isn't revisited until it, the preferences or the resume change
  (the issue's second security note): accepted.
- Planted posting text can steer the model into "matching" requirements with real but unrelated
  quotes (`checkJobMatches` proves a quote is in an atom, not that it meets the requirement). The
  harm is held to a higher score on Jobs: such a score never queues a job or counts toward a send
  rule.

## Observability

`fit.score`'s span already counts `fit.assisted` and `fit.assist_failed` whenever an assist is
passed. Each call is an `llm.call` span and an `llm_spend` row under route `job-match`.

## Out of scope

- Recording real fixtures and the live baseline (Paul's step 1).
- A command to re-score jobs that were scored by the rules alone.
- Requirements for board postings: those come only from a link's JSON-LD or `job-extract`.

## Open questions

None. The setting and migration from the first draft were dropped, per the orchestrator.
