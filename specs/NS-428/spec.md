# NS-428: job mail is never dropped as verification, and nudges hold after a rejection

Status: slice 1 merged (#1021); slice 2 with migration 0163 built; "Sort it yourself" remaining
Requirements: INB-003, INB-004, INB-012, RPL-004, VER-003, VER-006, RES-006, RES-007
Rules that apply: ADR-0014, ADR-0040, ADR-0043, ADR-0053, `.claude/rules/db.md`, `worker.md`

## Why
Paul's audit of 2026-12-10 (agent 8, #1014) found mail the inbox loses or mishandles silently:
- job mail with a code-shaped token was skipped as verification for good;
- a follow-up could go out after a rejection that came through a job site's mail;
- a failed Gmail read during a verification wait was reported as "no email came";
- mail sorted late never moved a status.

Paul: "As they come let's fix based on your recommendation on what was found."

## Behavior
Slice 1 (items 1, 2, 3 and 6):
1. **Triage.** A code in the body makes mail verification only when the subject also reads as
   verification (`SUBJECT_HINTS`: code, verify, sign-in, account…) or the sender is a job site's own
   mail domain (`fromAts`). A verification subject phrase still skips on its own.
   - INB-012 never lets a code reach the model, so such mail is kept only when the rules sort it
     (an authenticated sender's confirmation subject). Anything the model would have to read is
     still skipped. Paul's answer (via the orchestrator, 2026-12-11): keep INB-012 and add a
     model-free review path (slice 3).
2. **Nudges.** `readNudgeCandidates` gives `heldBy`, and `nudgesDue` files nothing while it is set:
   - `newer_mail`: a linked email from any sender (a job site's mail too) newer than the
     company-vouched one, sorted as anything but a confirmation or other news, or not sorted yet
     and received in the last `PENDING_HOLD_DAYS` (14);
   - `open_proposal`: an open status proposal of anything but a confirmation
     (`readApplicationsWithOpenProposals`, no limit).
3. **Verification wait.** `pollWindow`'s `timed_out` also says how many messages were offered and
   how many list reads worked. When every Gmail read failed and none was offered, the worker's port
   answers `unavailable` and presses no resend; an early failed read alone still allows the one resend.
4. **Late-sorted mail.** `readMailStatusCandidates` also takes mail sorted (`classified_at`) in the
   window, if it was received at most `LATE_SORT_EXTRA_DAYS` (46) before the window: 60 days with
   the funnel's 14.

Slice 2 (items 4 in part, 5 and 7; numbered on from slice 1):
5. **No claim while held back.** `writeReplyDraft` and `writePrepPlan` ask the kill switch and,
   through the optional `refusedUntil` port, the stored breaker read without asking (`refusedUntil`
   in `packages/domain`: no probe taken, nothing written) before they claim. Held back, they claim
   nothing, so an outage or a pause never uses up an approval's claims. A check that throws holds
   the request back too.
6. **A sent draft counts.** After an unknown outcome, the draft writer counts a SENT message with
   the approval's marker as the draft (Paul sent it from Gmail), never writing a second. A received
   message carrying the marker never counts: anyone can write a header.
7. **What waits is shown.** `GET /settings/google/writes` answers `waiting` (approved replies and
   prep plans, by the write loops' own readers; null when the count fails), and the "Drafts and
   prep time" card says what Paul approved that waits until he allows it.

Slice 2 also (migration 0163):
- **A fresh budget after Retry.** `runDrafts` and `writePrep` pass each approval's round (its
  letter count), and the ledgers allow `MAX_*_CLAIMS` claims per round; 0163 widens the two
  `attempt` CHECKs (1–10,000; `claimBudget`, at most 99 rounds).

Remaining (later):
- **Sort it yourself.** Code-bearing job mail the rules can't sort goes to the Inbox as "Sort this email
yourself", by headers only; Paul's pick is stored as a `user` classification, never anything about
the code.

## Acceptance criteria
- [x] A confirmation with a job code in its body is sorted by the rules, never asking the model;
      a neutral subject with a code is still skipped (`triage.test.ts`).
- [x] A code mail whose subject names a sign-in is still skipped (`triage.test.ts`), as are the
      existing verification cases.
- [x] A newer rejection from any sender, or an open rejection proposal, holds a nudge; a newer
      confirmation, old unsorted mail, a confirmation proposal or a dismissed one doesn't
      (`nudge-read.test.ts`, `follow-up.test.ts`).
- [x] A wait whose every Gmail read failed answers `unavailable` and keeps the window
      (`verification-port.test.ts`).
- [x] An email sorted in the window but received 20 days ago is read, and one received 70 days ago
      is not (`mail-status-write.test.ts`).
- [x] Neither writer claims while the switch is off, the stored breaker would refuse or reading
      it fails (`mail/gateway.test.ts`, `calendar/gateway.test.ts`).
- [x] A retried approval past its first 100 claims gets a fresh round.
- [x] A SENT message with the marker counts as the draft; a received one never does
      (`mail/gateway.test.ts`).
- [x] The write card's answer counts what waits, and the card words it
      (`google-write-connect.test.ts`, web `google-connect.test.ts`).

## Failure modes
- The proposal read fails: the nudge step stops as it would for any failed read (its existing letter).
- Gmail fails during a wait: the step hands the account step to Paul as `unavailable`, never
  resending.

## Observability
- Unchanged spans.
- `verification.poll` already carries `offered` and `last_error`.

## Out of scope
- Mail already stored as `skipped` stays skipped, since the first sorting stands. A re-sort needs its
  own ticket.
- Calendar items are NS-429.

## Open questions
- Whether Gmail keeps the `X-Northstar-Approval` header when Paul sends a draft from its web
  page (item 6 counts on it; if it doesn't, a second draft is written as before, never a send).
  To check once on a real send.
