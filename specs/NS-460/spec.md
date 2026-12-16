# NS-460: Open job pages when their document is ready, not when every resource has loaded

Status: in progress (#1171)
Parent: #794 (found by NS-459's fill-only run, #1169)
Requirements: APPLY-002, RES-005
Rules that apply: ADR-0028, ADR-0034, ADR-0042, `.claude/rules/gateways.md`

## Why
Paul's first fill-only run (2026-12-16) stopped five of 20 real postings (both Ashby jobs, both
Lever jobs, Apple's careers page) before any field was read: `page.goto` timed out. A diagnostic
Paul ran loaded the same pages in his own Chromium with no proxy: Apple fired `load` only after
21 to 27 s, and Lever's never fired headless (an hCaptcha frame and `cdn.lever.co` stayed pending),
while each page's document was there in seconds. Both browser drivers waited for `load`, so a
busy page, or one request that never ends, read as the site timing out. `openPosting` also halves
its 44 s budget for a first attempt and then reloads from scratch, so a 26 s page failed twice.

## Behavior
- Opening a page (`openPosting`, shared by the Greenhouse driver and the general filler, and the
  general filler's own `reach`) waits for `DOMContentLoaded`, then gives `load` a best-effort wait
  of at most `LOAD_SETTLE_MS` (10 s) within the remaining budget (`settle`). A `load` that never
  comes is never an error and never triggers a reload.
- A page that fires `load` within the settle is read exactly as before. A form a script renders
  later is still found by the readers' existing polls (entry polls, Ashby's form wait).
- `reach` also opens the Workday account and Oracle views (`accountSite`, `oracleSite`). Their
  readers poll for a late view (`VIEW_WAIT_MS` in `workday-site.ts` and `oracle-site.ts`), and a
  view they never recognize is Paul's handoff, as before.
- Nothing pressed changes: both drivers still read the page again (challenge, form, values)
  right before any click.
- Status checks, retry rules (transient errors, 502/503/504, Retry-After), the request guard, the
  checking proxy, host checks and the time budget are unchanged.

## Acceptance criteria
- [x] `openPosting` navigates with `waitUntil: "domcontentloaded"` (unit test).
- [x] A page whose `load` never fires opens after the settle, with one navigation (unit test).
- [x] The settle never outlasts the remaining budget (unit test).
- [x] In a real Chromium, a page with an image that never finishes opens and its form is found
  within the budget; with `load` restored the same test fails with `page.goto: Timeout`.
- [ ] Fill-only reaches past `page.goto` on the Ashby and Apple postings that timed out.

## Failure modes
- A page whose document never arrives still times out as before, counted against the host's
  breaker only as a timeout.
- A page still building its form after the settle is read by the existing polls; a form that never
  appears is `not_a_form`, as before.
- A Greenhouse board whose `load` runs past the settle may be read before react-select hydrates,
  so the read before approval and the one before submit can differ: the worst case is a
  `form_changed` handoff, never a wrong press (the form is read again before the click). Before
  this change such a page timed out instead.

## Observability
No new span attributes (`refuse.test.ts` holds the span to its codes). The table of NS-459's
fill-only run shows where each job stops.

## Out of scope
- Lever's hCaptcha: a challenge, Paul's (the driver already refuses a CAPTCHA-tied submit).
- Workday's 429 to automated reads, SmartRecruiters' bot check, Oracle tenants beyond the two
  named boards, and Google careers ingest: their own tickets.

## Open questions
- Ashby loaded in 5 s directly but timed out through Northstar's browser; the cause may be in the
  checking proxy's path. The re-run after this fix shows whether it remains.
