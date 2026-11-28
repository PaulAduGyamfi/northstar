# NS-297: What's set up: a session-only setup endpoint and the plain-words checklist logic

Status: approved (autonomous lane, ADR-0016; parent #493, issue #506; split out of #498)
Requirements: UX-001 (first run), OBS-002, NFR-SEC (no values leave the API)
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, `.claude/rules/tests.md`

## Why
The beta has to tell a nontechnical person what is left to set up, in everyday words, before
anything works. Today (#498) shows the checklist; this ticket gives it the facts and the words.

## Behavior
- `readSetupFacts` (`packages/db`, `setup-read.ts`, read-only) answers seven booleans for one
  candidate, never a value, id or count:
  - `resume`: a current resume import (`readScoringProfile`);
  - `contact`: stored contact details (`readContact`);
  - `factualAnswers`: the two answers every form asks, `work_authorization` (any country) and
    `needs_sponsorship` (`readProfileSettings`);
  - `preferences`: search preferences naming at least one job title (`readPreferences`, the same
    rule as `pnpm beta:check`);
  - `watchedBoard`: at least one watched board (`listWatches`);
  - `notifications`: at least one live browser subscription (`readLivePushSubscriptions`);
  - `running`: the `pipeline` pool beat within `WORKER_STALE_SECONDS` (`readWorkerHeartbeats`).
- API: `GET /setup` (session only, `apps/api/src/setup.ts`) answers exactly those seven booleans
  (a Zod-checked output, field by field); a read that fails answers 503.
- Web logic (`apps/web/src/setup.ts`, no page yet): `setupChecklist(facts)` gives the items still
  to do, in a fixed order, each with an everyday title and one next step: a page link (contact,
  notifications) or one short command. Done items drop off; all done gives an empty list.
  `runningLine(facts)` gives "Northstar is running" or "Northstar is paused: start it with
  `pnpm start`". The words avoid #494's banned list (a test).

## Acceptance criteria
- [ ] db: each fact true only when its record exists; a fresh candidate is all false; a stale
      heartbeat or a turned-off pool is not running; another candidate's records count for nothing.
- [ ] API: 401 without a session; the answer has exactly the seven boolean keys (no value or id);
      503 on a failed read.
- [ ] Web: item order and wording, done items dropped, empty when all done, the running line,
      and no banned word in any title, step or line.

## Failure modes
Postgres down: `GET /setup` answers 503 and #498's page will say it can't check right now.

## Observability
Read-only: the `api.request` span; no event (nothing changes).

## Out of scope
The Today and Queue screens (#498, after #494). Making `pnpm beta:check` reuse `readSetupFacts`
(a follow-up for the worker's owner).

## Open questions
- Which factual answers count as "the ones the forms need": decided as work authorization and
  sponsorship (decision in the PR).
