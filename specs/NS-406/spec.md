# NS-406: a push when a company confirms an application

Issue #966, parent #794. Paul, relayed by the orchestrator on 2026-12-10: "I get a confirmation email from the
company oh, thank you for applying … without me even doing anything".

## What changes

- **Payload** (`packages/domain`, `push-payload.ts`): `ConfirmedPush`,
  `{ v: 1, kind: "confirmed", id, checked }`, the application's id and whether the confirmation was
  checked. Never a company, subject or sender: a push carries ids and codes only (ADR-0032). Its
  words and paths are mirrored in `apps/web/public/sw.js` and held equal by the parity test:
  - checked: "Application confirmed", opening the application (`/pipeline/<id>`);
  - unchecked: "An email may confirm an application", opening the Inbox.
- **Claims** (`packages/db`, `push-event-write.ts`, migration 0153):
  `readConfirmedToNotify` / `claimConfirmedNotification`, key
  `application_confirmed:<id>:notify`, once per application. The rule is over the application's
  own events within 24 hours by the Gate's clock: the inbox run's move to `confirmed` by `system`
  with `mail_verified` (checked), or its `mail.status_proposed` toward `confirmed` (unchecked).
  Paul's own confirm from the Inbox (`mail_confirmed` by `user`) is never pushed.
  A proposal Paul already decided (dismissed, or followed by any status move) is skipped, and
  the "needs your attention" push no longer counts a proposal toward `confirmed`, so one email
  gives one push.
- **Worker** (`notifyPass`): pushed after an application sent and before fresh jobs, with the same
  claim-first rules. Letters go on `application:<id>`.
- **Applications**: a Confirmed chip (`inChip`), the Sent applications a company confirmed. They
  stay under Sent, so Sent's count matches Activity's.

## Rules that apply

ADR-0032 (push payload is ids and codes only), INB-011 (only the company's own domain moves a
status by itself), UX-020 (one status vocabulary).
