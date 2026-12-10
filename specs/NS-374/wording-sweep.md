# NS-374 robustness pass, minor findings: say each cause on its own

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374), "Robustness pass 2026-12-10", findings 7, 9, 11 and 12 ([M])
Requirements: RES-007 (dead letters), OBS-001 (if it isn't in the feed, it didn't happen),
APPLY-006 (handoffs)
Rules that apply: ADR-0007 (fail small, nothing silent), ADR-0042 (the general filler's browser),
ADR-0040 (the stored Google grant), ADR-0016, AGENTS.md

## Why
Six places tell Paul the wrong cause, or nothing at all:

1. **No browser shown as "sending off."** When the general filler can't open a job site because
   no Chromium is named, or the one named is a headless shell, the page says sending is off or
   paused (`browser_off`). Turning sending on doesn't help.
2. **Missing browser letter.** The submission run's `not_started` letter has the same problem: it
   says sending was off even when sending was on and no browser pool could run.
3. **`status_conflict` leaves nothing.** A submission that stops because the application wasn't
   waiting for approval opens no handoff, writes no letter and moves nothing.
4. **Greenhouse close failures go unrecorded.** When the Greenhouse driver's browser won't close,
   nothing is recorded. The general filler records the same failure on a span and in a letter.
5. **The sweep warns without cause.** A claim the stale-claim sweep closed says "it may have gone
   out" even when submit was never pressed (no press row, NS-389).
6. **A refused Google client shows no reason.** When Google's token endpoint refuses the reads
   client (a deleted client or a wrong secret), Status shows only "Having trouble".
7. **Discovery reports "ran" when it didn't.** It says "ran" when it read nothing: no job titles
   to match, or the web index didn't answer.

## Behavior
- **No browser (1).** The general filler's read gives one of two `package.needs_human` codes:
  - `browser_off`: sending is off in Paul's settings, or a safety switch is paused. Unchanged.
  - `no_browser` (new): sending is on but this machine has no browser the filler may use. Either
    `WORKER_CHROMIUM_PATH` is unset, or the browser failed the WebRTC check (a headless shell,
    `UnsafeBrowser`).

  The worker's `genericReady` now answers which of the two applies. The application page words
  `no_browser` on its own and links to Status, which already says what to set up.
- **No browser, letter (2).** The ending activity reads the setting in effect when it records a
  `not_started` run:
  - Sending off gives `not_started_sending_off`, as before.
  - Sending on (the pool wasn't running: no Chromium, a failed start, an unreadable setting) gives
    `not_started_no_browser`.
  - Both may be redriven by Paul's Try again (`readRedriveRounds`). Each has its own words.
- **`status_conflict` (3).** It records one `apply.submission` letter, `needs_human_status_conflict`,
  through the existing ending activity. This is behind `patched("ns-374-status-conflict-letter")`
  so runs in flight replay. It is never redriven, since nothing was tried.
- **Greenhouse close (4).** `launchFormDriver`'s close uses the general filler's rule:
  - The close has `BROWSER_CLOSE_MS` to finish. If it doesn't, an `apply.browser_close` span records
    `left_running` with the error's class.
  - The optional `onLeftRunning` hook then runs. The worker binds it to the same once-per-process
    letter.
  - There is no proxy to close.
- **The sweep's warning (5).** `listOpenHandoffs` gives `pressed`: whether the submission has a
  press row. `GET /handoffs` passes it on. The card says "it may have gone out" only when pressed.
  Otherwise it offers Pre-fill, as for any stop before the press.
- **Google client (6).** `googleReadAccess` answers `client_refused` when Google refuses the client
  itself. That is a 400 or 401 whose error is `invalid_client` or `unauthorized_client`.
  - The grant is not marked broken: reconnecting can't fix the client.
  - The pass records one `google.read_pass` letter a UTC day (`client_refused`). Its words point to
    the reads client in the settings file.
  - Status reads the pass as failed.
- **Discovery (7).** On Status's background list, a discovery pass with no job titles reads `off`.
  One whose index didn't answer reads `failed`. Only a `done` pass reads `ran`.

## Out of scope
- New outcomes for the background list (a `blocked` row would need a migration).
- Push words. The handoff push keeps its fixed "check before you send it again".
- "What the browser saw" keeps "It may have gone out" for every such stop. It shows only after
  the browser opened, and the sweep's `outcome_unknown` keeps no picture, so it is rarely wrong.

## Decisions made without Paul
- Paul (relayed 2026-12-10): "give all agents my yes to everything that needs my approval". New
  reason codes fit the existing dead-letter and needs-human shapes, so no migration is needed.
- "Blocked" for discovery reads as `off`, the closest outcome Status already has. Its words say it
  is waiting for job titles.
- The Pre-fill read (`readHandoffPackage`) refuses `MayHaveGone` only when the submission has a
  press row, the same rule as the card, so the card never offers a Pre-fill the server refuses.
- A left-running browser's letter is keyed per reason, so a general-filler one never hides that a
  Greenhouse browser still has its network.
