# NS-374 item 32: read the title and company of HN and feed postings that stay drafts

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 32 of the 2026-12-10 re-audit
Requirements: SRC-001 (a job from a posting, the model only with a provenance check), SRC-003,
SRC-006, OBS-001, RES-002, RES-009 (spend cap)
Rules that apply: ADR-0004 (code checks every value the model gives), ADR-0006, ADR-0007,
ADR-0016, AGENTS.md (`packages/sources`, "Untrusted text is data")

## Why
An HN "Who is hiring?" comment or a feed item whose first line plain code can't read is saved as a
draft with no title or company. A draft is never scored or queued, so those jobs are found and then
lost unless Paul fills each one in by hand. `jobs add` already reads such text with the
`job-extract` route and keeps only values the text holds (`checkJobProvenance`).

## Behavior
- **What is read.** After each board poll pass, before scoring, the worker reads up to
  `DRAFTS_PER_PASS` (5) of the candidate's drafts that have a description and have never been
  tried (`readExtractableDrafts`, `packages/db`, newest first). Each goes to the `job-extract`
  route as `{ url, text }` (the posting's own stored text, never fetched again).
- **What is kept.** Only the title and the company, and only where the draft lacks them, and only
  values `checkJobProvenance` keeps (each appears in the text). Nothing else on the job changes.
  With both present the job becomes `ready` and is scored in the same pass.
- **Once per job.** Each attempt is recorded once (`recordDraftExtract`, one event keyed
  `job:<id>:draft_extract`): `job.draft_completed` by `system` when it filled a field ("Northstar
  completed a draft job"), else `job.draft_extract_tried` with an outcome code (`not_a_job`,
  `unreadable`, `not_found`). A recorded job is never read again. Paul's own fill
  (`fillDraftJob`) is untouched; a field Paul set is never overwritten.
- **Held back or failing.** A held-back call (`agent:job-extract` off, the `anthropic` breaker,
  the spend cap) or a call that throws stops the step for that pass, records nothing, and the next
  pass tries again. A refused, cut-off or invalid answer is recorded as `unreadable`.
- **Limits.** Only with a Claude key (`config.draftingLlm`), at most
  `MAX_DRAFT_EXTRACTS_PER_DAY` (30) `job-extract` calls a UTC day (`countRouteCallsToday`, which
  also counts `jobs add`), through one gateway per candidate behind the switch, breaker and spend
  cap. A step that throws is logged by class and never fails the poll.
- **No second copy.** Before a draft is filled, the same content rule a posting meets at ingest
  (`findDuplicate`, SRC-006) runs over the saved jobs, the draft left out: a match is recorded as
  `duplicate` and the job stays a draft.
- **Visible.** The pass's result and span carry the step's answer (`drafts`: `capped`, or `ran`
  with tried, filled and `stoppedBy`, the class of a held-back or failed call; `failed` when the
  step threw); the events are the feed lines.

## Decisions made without Paul
Under Paul's "give all agents my yes to everything that needs my approval" (2026-12-10):
- Drafts are read again after saving, from storage, not before saving: a posting is never held
  back unsaved, and a draft the model can't read is recorded once and never costs a second call.
- Only the title and company are filled, and only where the draft lacks them; Paul's own value is
  never overwritten.
- The daily limit counts every `job-extract` call, `jobs add`'s too, so this step never adds more
  than 30 a day.
- A kept title or company must also pass the checks Paul's own fill gets: 1–200 characters and no
  hidden character (`plainName`; the database's write path holds the length too). A value that
  fails is not found.
- Claude refusing one draft's request (a non-retryable 400, 413 or 422) records that draft as
  unreadable and goes on; only a held-back or unanswered call stops the pass unrecorded.
- The route keeps its `fresh` priority for the spend cap: this step is bounded at 30 calls a day
  instead, and a separate route would need a new eval set.

## Out of scope
- `jobs poll` / `jobs run` don't run it (the worker's poll does).

## Tasks
- [x] `packages/db`: `readExtractableDrafts`, `recordDraftExtract`, with tests.
- [x] `packages/sources`: `completeDrafts`, with tests.
- [x] `apps/worker`: the board poll runs it before scoring, with tests.
- [x] Feed line for `job.draft_extract_tried`; docs.
