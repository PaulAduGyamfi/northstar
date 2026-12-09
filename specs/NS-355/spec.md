# NS-355: The worker plans interview prep and runs job embeddings on its own

Status: in progress (slice 1 merged: embeddings; slice 2: prep planning in the worker)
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

### Slice 2: prep planning in the worker
- `planPrep` (`packages/funnel`, `prep.ts`) is the plan-and-file half of `runPrep`, split out with
  no change to the command: it proposes prep for each confirmed, upcoming interview with no
  proposal and files each plan with the Gate. `storedPrepPorts` binds it to the stored readers
  and writers, for the command and the worker alike.
- `prepPlanWorkflow` (on `pipeline`, hourly, continuing as new after 100 passes) runs the
  `planPrep` activity per candidate. Busy time is what is stored (other interviews and plans); the
  worker never reads or writes a calendar. Approved plans still go to Google through `funnel prep`.
- Off unless `WORKER_PREP_PLAN=on` (a bad value stops the worker at start, like the other
  `WORKER_*` switches). On, `loadWorkerConfig` reads `funnel prep`'s settings and, like the command,
  needs a zone Paul named (`PREP_TIME_ZONE`, else `ALERT_TIME_ZONE`): a proposal is stored once per
  interview, so it is never made in a guessed zone. A missing or bad one never stops the worker:
  the loop isn't started, and the start log names the setting.
- The worker plans around stored busy time only, so with it on, `funnel prep --busy-from-calendar`
  comes too late for interviews the loop already planned. `.env.example` says so; Paul picks one.
- A pass that fails its 3 attempts is one `calendar.prep_plan` dead letter per run. Both steps
  are idempotent, so the loop and `funnel prep` can overlap.
- Status showing each loop is #713 (NS-351 slice 3), not this ticket.

## Acceptance criteria (slice 2)
- [x] A confirmed, upcoming interview gets one proposal and one filed plan; a second pass files
      nothing new.
- [x] A pass answers counts only, never an interview's or block's time.
- [x] Off by default; on with no zone, or a bad prep setting, starts no loop, names the setting
      only, and never stops the worker.
- [x] A pass failing every attempt is one letter per run, worded on Status.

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
