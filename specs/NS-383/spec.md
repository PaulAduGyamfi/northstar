# NS-383: Open a "Finish it yourself" card for every ending that needs Paul

Issue: #804 (Parent: #794, item 2). Requirements: APPLY-006, ACC-007, RES-* (fail small, never a
silent drop). ADRs: ADR-0002, ADR-0003, ADR-0029/0030 (Pre-fill).

## Problem

`HANDOFF_REASONS` (`packages/db`, `handoff-write.ts`) opens a handoff only for the challenges and
`unmapped_required`. A submission that stops at `form_changed`, `no_confirmation`, `driver_error`
or `outcome_unknown` leaves its application at `needs_human` with no card and no "I submitted it".
On Lever, SmartRecruiters and Workable those stops are the normal ending. So the application waits
for good, and Paul can't mark it sent.

## Slice 1 (this PR, no migration)

1. `HANDOFF_REASONS` adds `form_changed`, `no_confirmation`, `driver_error` and `outcome_unknown`.
   Each one opens a handoff in `recordNeedsHuman`'s transaction, as the challenges do.
2. The stale-claim sweep closes a crashed claim as `outcome_unknown` with no package in hand, so
   it passes no apply URL. `recordNeedsHuman` then reads the URL from the package the
   submission's own decision approved (`application_package`, else
   `generic_application_package`, the candidate's own), inside the same transaction. A package
   it can't find, or a URL the table refuses, opens no handoff, as today.
3. `status_conflict` still opens none: nothing was tried, and the application was never moved to
   `needs_human`. So "I submitted it" (`resolveHandoff`) would be refused.
4. The web card already words every reason (`REASONS`). It marks `no_confirmation`,
   `driver_error` and `outcome_unknown` "check before you send it again" (`MAY_HAVE_GONE`). It
   offers Pre-fill only where the extension knows the site and the form can't have gone out: so
   on `form_changed` for Greenhouse, Lever, Ashby and SmartRecruiters, never on a may-have-gone
   stop. Filling a form that may already have been sent invites a second application. That stays
   as it is, and tests pin it.

## Slice 2 (later)

Push for the new reasons. `PUSH_CHALLENGES`, the service worker's words and the notifier stay
challenge-only for now, since widening them touches the push payload's parity test.

## Rules that apply

- A handoff's URL is https only, and never goes in an event or span (`handoff-write.ts`).
- One handoff per submission (`apply_handoff_one_per_submission`), so a replay opens nothing new.
- No CAPTCHA or bot-check handling changes (ADR-0003).

## Done when

Each of the four endings opens one handoff with the stored apply URL, including a sweep's
`outcome_unknown`. `status_conflict` opens none. The web card's Pre-fill and check-first rules are
pinned by tests. `checks` is green.
