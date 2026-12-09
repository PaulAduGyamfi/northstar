# NS-353: A daily digest of routine items in To approve

Status: draft
Requirements: APR-002, APPLY-005, UX-011, OBS-005
Rules that apply: ADR-0002, ADR-0017, ADR-0032 (pushes), ADR-0043 (prep plans and nudges as
routine kinds), `.claude/rules/web.md`, `.claude/rules/db.md`, `.claude/rules/worker.md`

## Why
Paul (2026-12-09, #715, Parent #493) wants routine To approve items gathered into one card a day.
That covers drafted answers, follow-up nudges and interview prep plans. He approves or turns them
down together, and can still open each one. Applications and other email replies stay one by one.
The digest uses the existing batch decide (`POST /approvals/decide`, up to 100) and the undo
window. Routine items get one push a day instead of one per item.

## Behavior
**Slice 1: the digest card.**
- A waiting request is routine when it is one of these:
  - an `answer` (a drafted or typed answer, banked only after his approval);
  - a `prep_plan`;
  - an `email_reply` whose stored draft is exactly a follow-up nudge. That means `isNudgeBody`,
    no cites, no follow-up questions, and no Reply-To on another domain.

  Every other request is not routine. That covers applications, other replies and anything with
  no stored draft.
- `routineRequests` (`packages/db`, read-only) gives which of the given request ids are routine,
  from the stored rows only. `GET /approvals` gives each item `routine`. A failed read makes every
  item one by one, never routine.
- The Queue shows "Quick items" when any wait, before the one-by-one card. It is one card listing
  each item's kind and who it is for, with "Look at this one" for each (`splitRoutine`,
  `DigestCard`). It has "Approve all N" and "Turn down all N…"
  with a reason. Both go through the existing batch decide and show the same undo countdown.
  Routine items stay off the one-by-one card and rows unless Paul opens one, or a notification
  named it.
- A drafted answer is banked and later counts as reuse for Paul's send rule, so it is never
  approved unread: the card offers "Show the answer" on each, and Approve waits until every
  answer on it was shown (`digestActions`).

**Slice 2: one push a day.** (A routine request filed just after the day's push waits until the
next day's; if no pass reaches it within the 24-hour push window it gets no push at all, though it
still waits in To approve.) Routine requests are no longer pushed one by one. Once a UTC day,
the notifier pushes one digest push for every routine request waiting and not yet claimed:
"N quick items are waiting in To approve". It opens `/approvals`. Each request is claimed under
its own key, all or nothing, as the overflow push is. No migration is needed.

## Acceptance criteria
- [ ] `routineRequests` marks answers, prep plans and nudge replies as routine. A reply with any
  other body, cites, follow-ups or another domain is not routine, and neither is an application
  (db tests).
- [ ] `GET /approvals` gives `routine`, and a failed routine read gives none (API test).
- [ ] The digest card lists only routine items. Its buttons decide them all through
  `/approvals/decide`. Routine items leave the one-by-one card and rows unless opened (web tests).
- [ ] Plain-words and readability tests pass for the new words.
- [x] Slice 2: routine requests get no single push. One digest push a day covers the routine
  requests waiting, each claimed once (worker and db tests).

## Failure modes
- **The routine read fails:** every item shows one by one, as today.
- **A batch is partly refused** (for example a draft gone missing): the refused ones stay in the
  digest, with `summarizeOutcomes`' words.
- **A push is held back or not delivered:** it follows the existing `push.notify` letters.

## Observability
- The `GET /approvals` span gains `northstar.approvals.routine` (a count) and
  `routine_error` (an error class).
- Decisions write the Gate's existing events.
- Slice 2: the digest push records one `push.sent` or `push.not_delivered`, like the overflow
  push.

## Out of scope
- An email digest (OBS-005's email part).
- A per-kind digest setting.
- Changing what a policy may approve (ADR-0043).

## Open questions
- **The digest's day:** the digest is a UTC day, not Paul's time zone. A later slice can move it
  to his alert zone.
