# NS-355: The worker plans interview prep and runs job embeddings on its own

Status: in progress (slice 1: job embeddings after the board poll)
Requirements: SRC-006, CAL-003, RES-009, OBS-001
Rules that apply: ADR-0033, ADR-0035, ADR-0021, ADR-0031, `.claude/rules/worker.md`
Parent: #493

## Why
Two things run only when Paul types a command today: job embeddings (`jobs`, after each scoring
pass) and interview prep proposals (`funnel prep`). Neither needs a per-run Google consent for
the part that matters (embedding, and planning and filing prep), so the worker can run them itself.
Writing prep to the calendar and Gmail drafts still need their own write consent, so they stay
with the commands.

## Behavior
### Slice 1: embeddings after the worker's board poll
- `loadWorkerConfig` reads `config.embedding`: the OpenAI key and the shared spend caps, or null
  without a real key. A malformed cap stops the worker at start, as for drafting.
- After each board poll pass's scoring and alerts, `embedForPass` reads Paul's
  `job_embeddings` and `duplicate_threshold` (`embeddingSettings`, the command's own rule: his
  stored setting, else the file's). Off sends nothing. On with no threshold is `blocked` and sends
  nothing, and never stops the worker. On with both runs `embedPass` over the ready jobs whose text
  changed, through one embed client per candidate behind `agent:job-embed`, the `openai` breaker and
  the spend cap.
- The pass reports `embed` (`off`, `blocked`, `failed`, `stopped`, or counts) only when the worker
  has a key. A throw is logged by its class and never fails the poll.

### Slice 2 (next): prep planning in the worker
An hourly loop plans prep for confirmed, upcoming interviews and files each plan with the Gate,
the same plan-and-file step `funnel prep` runs, with no calendar write. Status shows each loop.

## Acceptance criteria (slice 1)
- [x] With no OpenAI key the pass has no embedding step and its result is unchanged.
- [x] Off in the app sends nothing; on with no threshold is `blocked` and sends nothing, even when
      the settings file turns it on.
- [x] On with a threshold embeds a changed job once; a second pass embeds nothing new.
- [x] Embeddings run after alerts; a failure leaves the poll's result and logs the class only.

## Failure modes
- OpenAI down or held back (switch, breaker, spend cap): `stopped`, nothing stored, the next pass
  retries the same jobs.
- The settings read fails: the step throws, it is logged by class, and the poll still counts.

## Observability
`jobs.embed_pass` span (counts), `northstar.board_poll.embed` on the pass's span, `llm_spend`
rows for each request, `job.duplicate_suggested` events for suggestions.

## Out of scope
Prep calendar writes and Gmail drafts (they need write consent; an ADR would decide stored write
grants). Dismissing a duplicate suggestion.

## Open questions
None.
