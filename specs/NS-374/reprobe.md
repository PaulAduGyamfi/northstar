# NS-374 item 33: a quarantined board re-probes slowly on its own

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 33 of the 2026-12-10 re-audit
Requirements: RES-002 (backoff), RES-003 (quarantine), SRC-003, SRC-012
Rules that apply: ADR-0007 (fail small), ADR-0015, ADR-0016, `.claude/rules/gateways.md` (board polling)

## Why
A board that fails 5 times in a row (2 when it is gone, NS-357) is quarantined, and
`dueWatches` leaves every quarantined board out until Paul presses "Try again". A board that was
down for an afternoon, or moved and came back, stays dark for good unless he notices, and the
jobs it posts in the meantime are never found.

## Behavior
- `dueWatches` no longer leaves quarantined boards out: a quarantined board is read when its
  `next_poll_at` passes, like any other, and still only under its `source:<ats>` switch and breaker
  (`admit`), its own lane (found boards at most `FOUND_POLLS_PER_PASS` a pass) and the poll lease.
- A board that is quarantined, or becomes quarantined, is next tried after
  `QUARANTINE_PROBE_MINUTES` (a day), or `GONE_PROBE_MINUTES` (a week) when its last answer was gone
  (a 404 or 410: `boardGone`), never sooner. The backoff below quarantine is unchanged.
- At most `QUARANTINE_PROBES_PER_PASS` (2) quarantined boards are probed a pass, in due order; the
  rest stay due. Every board quarantined before this change is due at once after it ships, so the
  cap spreads that backlog out: failing probes can't open an ATS's breaker for Paul's healthy
  boards in one pass, or take every found board's slot. A pass counts only newly quarantined
  boards, never a probe that failed again.
- A probe that works puts the board back to `ok` with its failures cleared, as Paul's retry does,
  and writes `source.retried` by `system`: "Northstar started checking … again". A probe that fails
  keeps it quarantined and waits the same long time again. `source.quarantined` is still written
  once, when the board first goes quarantined.
- Status, Companies to watch, the feed and `jobs watch list` say the board is checked once a day
  or less, not that it stopped. "Try again" still checks it now.

## Decisions made without Paul
- Two existing assertions encoded the old rule and change with it: `dueWatches`' "quarantined
  ones never" test, and the backoff test, whose 4- and 5-failure cases now quarantine (covered by
  the new probe tests). Nothing else is loosened. AGENTS.md stops on an assertion change, so this
  PR waits for Paul to confirm these two before it merges.
- Two probes a pass at most, so the deploy-time backlog drains over a few passes.
- A day between probes, a week for a gone board. A day keeps a recovered board's jobs at most a
  day late; a week keeps a dead URL to about 50 requests a year. Both stay under the board's switch
  and breaker, so a paused ATS or an open breaker is never probed.
- No migration: the existing `next_poll_at` and `status` columns carry it, and the recovery event
  reuses `source.retried` with actor `system`.
- No new event for a failed probe beyond `source.polled`, which already records each read.

## Acceptance criteria
- [x] `dueWatches` returns a quarantined board whose `next_poll_at` has passed (test).
- [x] A board that becomes quarantined is next due a day later, or a week when gone (test).
- [x] A failed probe keeps it quarantined, due a day (or a week) later (test).
- [x] A probe that works returns it to `ok` and writes one `source.retried` by `system` (test).
- [x] A quarantined board whose switch is off or breaker is open isn't read (test).
- [x] Status and the board's page words pass the plain-words and readability tests.
