# NS-374 item 23: a push when Northstar applies, and when a company writes back

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 23 of the 2026-12-10 re-audit
Requirements: APR-003 (notifications), INB-003 (mail kinds), OBS-001, RES-006 (at most once)
Rules that apply: ADR-0032 (web push: fixed words, ids and codes only), ADR-0016, AGENTS.md (Web push)

## Why
Paul's phone hears about handoffs, waiting requests and fresh jobs, but not about the two moments
he cares about most: an application went out, and a company answered one. Other auto-apply tools
push on both. Until now he had to open Northstar to find out.

## Behavior
- **Applied.** When the Apply Gateway moves an application to `submitted` (`submittedVia` `auto` or
  `approved`: Northstar sent it), the notifier pushes `{ v: 1, kind: "applied", id }` (the
  application id) once. "Application sent" / "Northstar sent one of your applications. Open it to
  see what was sent." A tap opens that application's page (`/pipeline/<id>`), where "What was
  sent" is. Paul's own "I submitted it" or "I applied" (`handoff`) is never pushed: he did it.
- **A reply came.** When the inbox run sorts an email that belongs to one of Paul's applications
  (linked by a step, or by Paul) as a company's answer, the notifier pushes
  `{ v: 1, kind: "reply", id, about }` once (the `mail_classification` row's id). `about` is a code:
  `interview` (an interview request or scheduling), `assessment`, `offer`, or `other` (a rejection,
  a follow-up the company asks for, anything else). A rejection reads as `other`, so the lock screen
  never says "rejected" (UX-045). Only the rules' reading may say `offer`: an offer the model sorted
  reads as `other`, as `mailStatusDecision` treats it as a proposal. Confirmations and recruiter mail are never pushed. A tap opens the
  Inbox.
- **Window.** Each is pushed only within 24 hours of the event by the Gate's clock
  (`APPLIED_PUSH_WINDOW_HOURS`, `REPLY_PUSH_WINDOW_HOURS`), so turning notifications on sends no
  backlog. A reply needs both: received and sorted within the window, so an old email sorted late
  (the first read after Gmail is connected, a retried letter) is never pushed.
- **At most once.** The same claim rules as every push: one claim per item key
  (`application_submitted:<application id>:notify`, `mail_reply:<classification id>:notify`,
  migration 0147 widens the key's CHECK), taken in a transaction that checks the item again, before
  any push; a claim left with no result is an `outcome_unknown` letter, never sent again. A push no
  browser took is a `push.notify` letter on `application:<id>` or `mail_classification:<id>`.
- **Order.** A pass pushes handoffs, waiting requests, then replies, applied, and fresh jobs, at
  most 20 of each kind a pass.
- The payloads are strict, at most 256 bytes, mirrored in `sw.js` (held equal by the parity test),
  and the service worker opens only `/pipeline/<uuid>` and `/inbox` beyond the paths it already
  takes.

## Acceptance criteria
- [x] `AppliedPush` and `ReplyPush` parse strictly; `pushWords` and `pushPath` give their words and
      paths; the service worker agrees (parity test).
- [x] Migration 0147 lets the two new keys in and still refuses any other.
- [x] `readAppliedToNotify` lists only Northstar's own submissions in the window with no claim;
      `claimAppliedNotification` re-checks it and claims once.
- [x] `readRepliesToNotify` lists only answer kinds on an application, in the window, with no
      claim; `claimReplyNotification` re-checks it and claims once.
- [x] `recordPushResult` records each with its own fixed-word feed line.
- [x] The worker pass pushes both once, and a stale claim of either kind is a letter on its subject.

## Out of scope (Remaining on #794 item 23)
- A push for "needs your attention" (dead letters, mail proposals, `package.needs_human`, a broken
  Google grant).
