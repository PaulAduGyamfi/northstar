# NS-379: Status says when scoring can't run, and the board poll keeps the score result

Issue: #800 (agent-filed, Parent: #794, robustness audit item 28). Requirements: RES-013 (health
model), MAT-003 (fit bands), SRC-012 (freshness). Rules: ADR-0007 (fail small, never silent).

## Problem

- **Scoring does nothing silently without its inputs.** `scorePending` answers `no_profile` or
  `no_preferences` while there is no current resume import or no saved search preferences. In
  that state every new job stays unscored, so nothing reaches the queue band.
- **Nothing says so.** The worker's board poll calls the scoring port and throws its answer away
  (`score: … => Promise<unknown>`), and Status has no part for it.

## Change

**The board poll keeps the result.** `BoardPollPorts.score` returns `ScoreRun`. A pass that ran
adds `scoring` (`done`, `no_profile` or `no_preferences`) and `scored` (jobs scored, 0 unless
`done`). Both go on the `board_poll.pass` span. These are codes and a count only, since the
result lands in Temporal's history.

**Status names what is missing.**
- `HealthInput.scoring` is `{ resume, preferences }`, two yes-or-no answers.
- `systemHealth` adds one `setup` part per missing input:
  - `scoring:resume`: "Northstar can't score new jobs until you add your resume".
  - `scoring:preferences`: "…until you say what jobs you want".
- Each is **degraded**, never down: jobs are still saved, they are just not scored. A degraded
  part also leaves Today's "Set up sending" button alone, since that button looks for a down
  `setup` part.
- With both inputs stored, there is no part.

`readSystemHealth` reads both with one-row queries, using the same rules as
`readScoringProfile` (the current `resume` import) and `readPreferences` (any version).

**The page.** Status words each part in `apps/web/src/health.ts`:
- **Meaning:** what waits and that the jobs are still saved.
- **Link:** "Go to Your resume" (`/settings/resume`) or "Go to What jobs you want"
  (`/settings/jobs`).
- **Names:** "Your resume" and "What jobs you want" in `PARTS`, held equal by the parity test.

## Not changing

- No migration and no new event.
- Scoring itself is unchanged.
- The API's health schema is unchanged: the parts use the existing `setup` kind.

## Tests

- **domain:** no part with both inputs; one part each for a missing resume and missing
  preferences; two parts when both are missing; nothing when the caller didn't read scoring.
- **db:** `readSystemHealth` on PGlite with neither input, a resume only, preferences only, then
  both.
- **worker:** the pass keeps `done` with its count, and keeps `no_profile` and `no_preferences`
  with 0.
- **web:** each part's label, meaning, link and count, and that a prototype name such as
  `toString` is never read as a scoring part.
