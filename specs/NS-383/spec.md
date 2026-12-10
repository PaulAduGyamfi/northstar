# NS-383: Open a "Finish it yourself" card for every ending that needs Paul

Issue: #804 (Parent: #794, item 2). Requirements: APPLY-006, ACC-007, RES-* (fail small, never a
silent drop). ADRs: ADR-0002, ADR-0003, ADR-0029/0030 (Pre-fill), ADR-0032 (web push; slice 2
widens item 4's handoff reason from the challenges to every handoff reason, still fixed codes).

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

## Slice 2 (no migration)

Push for every reason a handoff opens for, not only the challenges (#804 item 4).

1. `packages/domain` (`push-payload.ts`): `PUSH_ENDINGS` (`unmapped_required`, `form_changed`,
   `no_confirmation`, `driver_error`, `outcome_unknown`) and `PUSH_HANDOFF_REASONS` (the
   challenges and those). `HandoffPush.reason` takes any of them, still a fixed code, and
   `status_conflict` is still refused.
2. Their words are the feed line's (`handoff.opened`, `STOP_WORDS`), so the push and its feed line
   read the same: "The company's job site stopped at a form Northstar can't fill in safely by
   itself. Open Northstar to finish it." The three stops where the form may already have gone out
   (`no_confirmation`, `driver_error`, `outcome_unknown`, `MAY_HAVE_GONE_REASONS` in
   `packages/db`) end "Open Northstar and check before you send it again." instead. The service
   worker keeps a copy, held equal by the parity test. A service worker from before this change
   shows its generic line for a new reason, never the push's text.
3. `packages/db` (`readHandoffsToNotify`): lists a handoff for any of `HANDOFF_REASONS`, but one
   for an ending only when it opened in the last 24 hours by the Gate's clock
   (`ENDING_PUSH_WINDOW_HOURS`). The NS-383 handoffs already open when this ships are never
   pushed: Paul has seen them on the card, and a backlog would arrive at once. A challenge has no
   window, as before.
4. `apps/worker` (`notify.ts`): pushes any `PUSH_HANDOFF_REASONS` reason. Claim, at most once,
   switch, breaker and stale-claim rules are unchanged (`apply_handoff:<id>:notify`).

Not changed: `status_conflict` opens no handoff and has no push. The approve and see actions stay
application-package only. Nothing about a stop's form, URL or fields goes in a push.

## Rules that apply

- A handoff's URL is https only, and never goes in an event or span (`handoff-write.ts`).
- One handoff per submission (`apply_handoff_one_per_submission`), so a replay opens nothing new.
- No CAPTCHA or bot-check handling changes (ADR-0003).

## Done when

Each of the four endings opens one handoff with the stored apply URL, including a sweep's
`outcome_unknown`. `status_conflict` opens none. The web card's Pre-fill and check-first rules are
pinned by tests. Slice 2: each of the five endings opens a handoff that is pushed once, within
24 hours of opening, in the feed's words. `checks` is green.
