# NS-592: Flag postings whose open-ness cannot be verified, source-agnostic

Status: built, in review (issue #1510, Parent #1257, agent-filed)
Requirements: SRC-010 (posting liveness), SRC-013 (fit drives the queue)
Rules that apply: ADR-0003 (no evasion: no new host to make a posting checkable), NS-484/NS-486
(no-sources: the UI never names how Northstar finds jobs), `.claude/rules/gateways.md`,
`.claude/rules/db.md` (job reads), `apps/web` Daylight rules

## Why
Posting liveness (NS-173) re-checks a saved job only when its ATS has a public posting API we may
ask (`checkTarget`). Every other job is never checked, and Jobs shows it exactly like one that was
just confirmed open. Paul can spend an application on a role that closed weeks ago without any
hint that Northstar never could tell.

## Behavior
- `postingUncheckable({ ats, url })` (`packages/sources`, `liveness.ts`) answers true when the
  stored link can't be re-checked: `checkTarget(url)` is null or names another ATS than the stored
  one. It is the same rule the liveness pass already uses to skip a job (`checkPass` now calls it),
  so the badge and the pass never disagree. Plain code over stored fields: no request, no new host.
- `listJobs` and `readJobDetail` (`packages/db`) also return the job's stored `ats` and its stored
  link (`checkUrl`), the fields the rule reads. No migration.
- The API's Jobs list and job page answers carry `openUnverified: true` for a ready job whose
  posting isn't known closed and whose link is uncheckable; absent otherwise (older web builds
  ignore it).
- Jobs and the job page show a neutral badge on such a job: "Can't confirm it's still open", with
  the sentence "Northstar can't check whether this posting is still open. Look at it before you
  apply." The words name no job site, board or source (no-sources rule).
- A checkable posting shows exactly what it does today (open, or "The job posting has closed.").

## Acceptance criteria
- [x] `postingUncheckable` is true for a link with no checker, a link whose ATS differs from the
  stored one, and a link no ATS reads; false for each checkable ATS's own link.
- [x] The liveness pass's `unchecked` count is unchanged (existing tests stay green).
- [x] Jobs and the job page answer `openUnverified: true` only for a ready, not-closed,
  uncheckable job; never for a checkable, closed or draft one.
- [x] The web shows the badge only for `openUnverified`, and its words pass `namesSource` and name
  no ATS (extended `no-sources.test.ts`).

## Failure modes
No new dependency or call. A job with no stored ATS or an unreadable link counts as uncheckable,
the safe side: Paul is told to look, never told it is open.

## Observability
No new events or spans: the flag is derived on read. The liveness pass's `unchecked` count already
says how many jobs it skips.

## Out of scope
A new liveness checker or host (ADR-0003, rejected as evasion); reordering the queue or the
queueing rule by this flag (a later ticket if Paul wants it); naming the site anywhere.

## Open questions
None.
