# NS-374 item 25: a failed alert or embedding pass is a letter, not only a log line

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 25 of the 2026-12-10 re-audit
Requirements: RES-007 (work that fails ends visibly), OBS-001, SRC-015 (fresh-job alerts)
Rules that apply: ADR-0007 (fail small, never a silent drop), ADR-0016, AGENTS.md (dead letters)

## Why
The worker's board poll runs the fresh-job alert pass and the job embedding pass after scoring.
When either throws, `wiring.ts` only logs the error's class (`onAlertError`, `onEmbedError`), so
a step that keeps failing is invisible on Status: alerts stop arriving and nobody is told.

## Behavior
- When the alert pass or the embedding pass throws, the board poll still finishes, as now. It
  also records one `jobs.poll` dead letter (a known kind, so there is no migration), with reason code
  `alert_pass_failed` or `embed_pass_failed`, 1 attempt. Each is keyed
  `jobs.poll:<candidate>:<step>_pass_failed:<UTC day>`, so a step that fails every minute is one
  item a day under "Needs your attention", not 1,440.
- A letter that can't be recorded never fails the poll. Its error's class is logged instead, and
  the next failing pass tries again.
- An embedding request that was held back or failed (`stopped`) is not a throw and makes no
  letter: its breaker and spend cap already show on Status.
- Status words: `alert_pass_failed` and `embed_pass_failed`, plus the words that were missing for
  the board poll's and discovery's own pass letters (`poll_pass_failed`, `discover_pass_failed`),
  which until now read as "something went wrong that Northstar can't name yet".

## Acceptance criteria
- [ ] An alert pass that throws gives the pass `alerted: false`, logs the class and records one
      `alert_pass_failed` letter with the day's key (test).
- [ ] An embedding pass that throws gives `embed: failed` and one `embed_pass_failed` letter (test).
- [ ] A letter write that throws or is refused leaves the pass's result unchanged (test).
- [ ] The four reason codes have plain words that pass the plain-words and readability tests.
