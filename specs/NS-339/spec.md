# NS-339: Every "needs you" says what it needs and where to give it

Status: built (slice 1, reworked after #709 and #710)
Requirements: UX-013, UX-014, UX-020, APPLY-006
Rules that apply: `.claude/rules/web.md` (plain words, readability, `needsLinks`), `.claude/rules/api.md`

## Why
Paul, testing the beta (2026-12-03): "Application status changed to 'needs you', but there's
nothing for me to do. It doesn't state what it needs from me explicitly, nor does it show, tell or
direct me where to provide what it needs." Main's #709 and #710 (from Paul's own sessions) gave the
application page blocker sentences, settings links and inline answers. This slice closes the gaps
left after them.

## Behavior
- The API passes on the general form filler's stop codes, which it dropped before:
  `unmapped_required`, `invalid_package` and NS-316 slice 8b's `no_apply_page`, `browser_off`,
  `page_challenge` and `not_a_form`. Before this, those stops reached the page as "Northstar
  needs something from you" with no detail.
- Each of those codes has its own sentence (`STOP_SENTENCES`, `apps/web/src/progress.ts`).
- `browser_off` (sending applications is off or paused) links to Settings → "What Northstar does
  for you", where sending is turned on (mostly the `apply_browser` setting; Status can't change it).
- A stop whose codes are all unknown, or that gave none, links to Status, "See what needs a look"
  (`fallbackLink`), so no stop is a dead end.
- Main's choice stands: a stop the job site must answer (Northstar can't fill the form) says so,
  with no link to the posting (`application-blockers.test.tsx`).

## Acceptance criteria
- [x] A test per reason code: its sentence, and its link or the reason it has none
      (`apps/web/src/progress.test.ts`).
- [x] The API passes on the six codes (`apps/api/src/progress.test.ts`).
- [x] An unknown code or empty stop links to Status.
- [x] The plain-words, readability, phone and state tests pass over the page.

## Failure modes
Read-only; no new dependency. An unknown code is never shown raw.

## Observability
No events. The `api.request` span as for every endpoint.

## Out of scope
- Today's "Up next" and To approve counting these stops.
- A button to apply on the job site for a stop Northstar can't fill: main's test says the page
  shows no posting link there, so that is Paul's call.
- "I applied" for an application still being prepared: `queued` can't move to `submitted` in the
  state machine (`docs/requirements/03-auto-apply.md`).
