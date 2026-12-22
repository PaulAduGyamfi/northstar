# NS-602: Make the challenge handoff fast

Status: slice 1 approved by Paul (2026-12-22)
Issue: #1537 (`agent-filed`, Parent: #794)
Requirements: OBS-001, VER-*, RES-*
Rules that apply: ADR-0003, ADR-0029, ADR-0030, ADR-0032, ADR-0061, ADR-0080, `.claude/rules/gateways.md`,
`web.md`, `db.md`

**Hard boundary.** Northstar never solves, bypasses or hides from a check. The extension never submits
and never touches it. Only Paul answers it. The two-minute live window, the 2-minute grant, the
10-minute arm and the one-time code stay exactly as they are.

## Why (the audit, 2026-12-22)
Ranked by time lost, with where each happens:
1. **No signal during the live window.** On Ashby and hosted Lever the check shows after the one press,
   for at most 2 minutes (`LIVE_CHECK_MS`, `liveVerification`). Paul learns of it only from the in-app
   banner (`LiveVerification`, polled every 4 s), so with no Northstar tab open the window passes unseen.
   The handoff push comes only after the window and its follow-up wait (`AFTER_CHECK_SEND_MS` or
   `ASHBY_RECEIPT_WAIT_MS`, 30 s), plus up to a minute of the notifier's loop: about 3.5 minutes after
   the check appeared.
2. **The handoff push lands on Activity** (`pushPath` → `/`), not on the application and its card.
3. **Filling takes about 7 steps:** tap the push, find the card, open "Other options", "Fill with the
   extension", "Open the site", the extension icon, "Fill this application". It is about 9 with the
   code when one-click filling is off.
4. **Notifier cadence:** about a minute between a challenge handoff and its push
   (`DEFAULT_NOTIFY_INTERVAL_MINUTES = 1`, the sleep after each pass).
5. Two things this ticket leaves as they are, by design:
   - a check after the press can't be filled (`MayHaveGone`), since a second press could send twice;
   - on most sites a CAPTCHA withdraws the application with no card (`skipForCaptcha`). That is
     Paul's choice to change, not this ticket's (open question 1).

## Behavior (slice 1)
1. **A push while the live window is open.** When the driver opens a live check (`offerVerification`),
   the worker sends one push at once: a new kind `live_check` with the application id and a fixed check
   code (`captcha` or `email_code`) only. The words are "Finish a check now" over "A job site wants to
   see that you're a person." or "A job site emailed you a code to type in.", then "You have 2
   minutes. Open Northstar now." (as built: they name which check, which the payload already carries;
   no site, no code). A tap opens that application's page, where the existing banner already
   offers the check.
   - At most once per submission: it is claimed before it is sent.
   - It goes through the push switch, its breaker and `endpointAllowed`, as every push does.
   - It never carries a company, URL, puzzle or code, and it never acts.
2. **The handoff push lands on its application.** `HandoffPush` gains the application id, and
   `pushPath` sends a tap to `/pipeline/<applicationId>`, a path the service worker already opens.
   The words are unchanged.
3. **A challenge handoff is pushed at once.** Right after a challenge handoff opens (`captcha`, `mfa`,
   `login`, `account`), the worker wakes the notifier instead of waiting for its next minute. The
   claim stays at most once, so a wake can never push twice.
4. **One step from the card to a filled page.** On a person-check card that can be filled (`prefill`
   true: before the press, extension ready, one-click filling on), the main step becomes "Fill it and
   open the site". It arms from its own click handler (ADR-0080), then opens the site in a new tab
   (`safeHref`). Path: tap the push, "Fill it and open the site", the extension's "Fill this
   application": about 3 steps instead of 7. With one-click filling off the card is unchanged:
   `GET /handoffs` says `oneClickOn` (the `agent:one-click-fill` switch; a failed read is off). The
   browser may block a tab opened after the arm's answer, so the note after it says to use "Open the
   site" if no tab opened.

## Behavior (slice 2, after slice 1 merges)
5. **Challenge-to-done time.** A read-only measure, as NS-568 did: for challenge handoffs, the time from
   the stop to the handoff closing, and how many closed as sent, by usual time and nine in ten, "too
   few yet" below the minimum. It is shown on the metrics page, with nothing stored.

## Acceptance criteria (slice 1)
- [x] A live check sends one `live_check` push at once, and a second offer for the same submission
      sends none (test).
- [x] No push payload, event or log names a company, URL, puzzle, code or page text (test over every
      new kind).
- [x] A handoff push opens `/pipeline/<applicationId>`, and the service worker takes nothing else
      new (test).
- [x] A challenge handoff wakes the notifier, and a second wake pushes nothing more (test).
- [x] The card's main step arms and opens the site only from the click, and only where `prefill` was
      already allowed and one-click filling is on (test). The grant, arm and window constants are
      unchanged (tests pin `GRANT_TTL_MS`, `ARM_TTL_MS` and `LIVE_CHECK_MS`).
- [ ] `/verify` green in domain, db, gateways, worker, api and web.

## Out of scope
Solving, skipping or hiding from any check; filling after a press; changing which sites withdraw on a
CAPTCHA; the grant, arm or window lengths; the phone (the extension is desktop only).

## Open questions
1. Should a CAPTCHA on Greenhouse and the other sites still withdraw the application with no card
   (today's `skipForCaptcha`), or open a card like Ashby and Lever? This ticket changes nothing there
   unless Paul says so.
2. The `live_check` claim may need the push claim's key check widened, which is a migration. If so, it
   is recorded as a decision in the PR. **Answered:** it did; migration 0201 adds the `live_check`
   prefix to `push_notification_item_key_shape`, recorded under the PR's decisions.
