# NS-380: Queue only jobs Northstar can prepare

Status: in progress
Issue: #801 (agent-filed, Parent: #794, item 3)
Requirements: APPLY-001, APPLY-007, MAT-003, RES-007
Rules that apply: ADR-0007, ADR-0034, `.claude/rules/db.md`, `.claude/rules/worker.md`

## Why
The queueing rule (`readQueuePass`) takes every ready job in the queue band. It never asks whether
Northstar can build an application package for it.

Today a package can be built only for two kinds of job:
- a Greenhouse source with a posting id (`preparePackage`);
- a job with no ATS source whose page the general filler may open (`genericApplyUrl`).

A Lever, Ashby, SmartRecruiters, Workable or Workday job is queued anyway. It uses one of the
day's slots (default 5), then stops at `no_ats_source` / `no_form` and waits for good. A Greenhouse
job that could have gone out waits until the next day instead.

## Behavior
- One rule in `packages/domain`, `preparableKind(sources)`, says whether a job's sources can be
  prepared and how:
  - `greenhouse`: a Greenhouse source with a posting id;
  - `generic`: no source has an ATS, and one source's URL passes `genericHost`;
  - otherwise null.
- `preparePackage` and `genericApplyUrl` use the same rule, so the queue and the package step
  can't disagree.
- `readQueuePass` reads the queue-band jobs' sources and keeps only jobs the rule names. It counts
  the rest as `cantPrepare`.
- `queueReadyJobs` gives `cantPrepare` in its result. The starter's pass returns it beside
  `sameCompany`, so it is kept with the pass in Temporal's history. Nothing is dropped silently:
  Jobs still lists each such job with its score.
- Paul's own "Prepare an application" (`queueJobForUser`) is unchanged. He can still pick any job,
  and the application shows the same stop it does today.
- The worker also passes `termsFor` as `mayOpen`. A no-ATS job whose only page is on a prohibited
  site, such as one saved from LinkedIn text, would be refused by the filler after it used a slot,
  so it is left out too. The package step's own rule is unchanged.
- A generic job still queues while sending is off. Its stop (`browser_off`) is one Paul clears in
  Settings, unlike an ATS with no package step.

## Acceptance criteria
- [x] `preparableKind`, with tests:
  - Greenhouse with a posting id → `greenhouse`;
  - Greenhouse without a posting id → null;
  - Lever, Ashby, SmartRecruiters, Workable or Workday → null;
  - no ATS with an https public page → `generic`;
  - no ATS with only an http or IP page → null;
  - a mix of Greenhouse and Lever sources → `greenhouse`.
- [x] `preparePackage` and `genericApplyUrl` decide through it, and their existing tests still pass.
- [x] `readQueuePass`, with tests:
  - a queue-band Lever job is left out and counted as `cantPrepare`;
  - a Greenhouse job and a no-ATS job are kept;
  - an unpreparable job doesn't hold back a preparable one at the same company.
- [x] `queueReadyJobs` returns `cantPrepare` (test), and the starter's pass result carries it.
- [x] AGENTS.md and `.claude/rules/db.md` describe the rule.

## Failure modes
A failed sources read fails the pass as before: the starter's retries, then a `pipeline.start`
letter. No new dependency.

## Observability
`QueueResult.cantPrepare` is in the starter pass's result, beside `sameCompany`. It is a count only. The starter has no span.

## Out of scope
- Making Lever, Ashby, SmartRecruiters, Workable or Workday preparable. Ashby is #793. The others
  stay handoffs or need Paul (#794).
- A card for stuck applications (#794 item 2).

## Open questions
None.
