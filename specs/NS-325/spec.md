# NS-325: Approve an application in one tap from a notification

Status: in progress (autonomous lane, ADR-0016)
Issue: #571 (agent-filed, `Parent: #493`)
Requirements: APR-003 (a push notification can approve directly), APR-001, APR-004, S1 (at most
one click per submitted application, `docs/00-vision.md`)
Rules that apply: ADR-0002, ADR-0017 (undo window), ADR-0018 (sessions), ADR-0022 (passkeys),
ADR-0024 (a passkey for one action), ADR-0032 (web push, amended by ADR-0041), ADR-0041 (this ticket's record), `.claude/rules/web.md`

## Why
S1 says applying takes at most one click. Paul turns on auto-submit for strong matches. Every
other application waits in To approve, and a push today only opens the app, because ADR-0032
item 7 says a push never approves. So one application takes several taps: open the notification,
sign in if needed, find the card, then approve.

## Build (after Paul accepted ADR-0041 on 2026-12-03, #646)
Paul's answers: a passkey only when signed out; the Queue's own Approve stays one tap; computer only.
Signed out, the page asks Paul to sign in with his passkey (the existing sign-in ceremony), then it is
the signed-in page; no request-bound ceremony and no new unauthenticated route (#646, d0d8728).
- **Slice 1 (API):** `POST /approvals/approve` (session only, `apps/api/src/approvals.ts`, beside
  `/approvals/decide`): exactly one lowercase UUID; refused with nothing decided unless the stored
  request is a pending `application_package` (`ports.list`) with a stored package
  (`missingPackages`); decided by the Gate as Paul's, with its own undo window; `409
  already_decided` when a decision landed meanwhile. Span `northstar.approve.via: approve_page`.
- **Slice 2 (page and notification):** `/approvals/approve?request=<id>`, the service worker's
  "Approve" and "See it" actions on `application_package` pushes only, words through the
  plain-words and readability tests, screenshots.

## Behavior
The first PR was the decision only. It writes ADR-0041 (Proposed), which amends ADR-0032 items 4
and 7. No code changes until Paul accepts it. The build slices it lists are later tickets.

## Acceptance criteria
Decision PR (#640, merged):
- [x] ADR-0041 exists in the house format and covers which request, what proves it is Paul, the
      undo window, the kinds, the resume, the threat model and the build slices.
- [x] ADR-0032 is not edited; ADR-0041 names the items it amends. AGENTS.md mentions it.

Slice 1 (tests in `apps/api/src/approvals.test.ts`):
- [x] `POST /approvals/approve` needs a session (401 without), takes exactly one lowercase UUID
      (400 for an uppercase id or a list) and decides nothing on a refusal.
- [x] It approves only a pending `application_package`, read from storage (a pending reply with the
      same id is refused, `404 not_pending`), with a stored package (`409 missing_package`).
- [x] It calls the Gate once for that one id as Paul's and answers the decision id and when it
      takes effect (the undo window is the Gate's own).
- [x] A decision that landed meanwhile is `409 already_decided`; a withdrawal is `404 not_pending`.
- [x] A storage read that fails is `503 unavailable`, deciding nothing.

Slice 2 (tests in `packages/domain/src/push-sw-parity.test.ts`, `apps/web/src/approve-one.test.tsx`):
- [x] Only an `application_package` push gets "Approve" and "See it"; the service worker's copy
      matches `pushActions` and `pushApprovePath` for every kind.
- [x] Only "Approve" opens the approve page; a plain tap or "See it" opens the card; only
      Northstar's own paths open, the approve page only with its request's id.
- [x] The page names the job on its one button and approves nothing until it is pressed; a request
      that no longer waits, or another kind, says it isn't waiting.
- [x] Signed out, it asks for the passkey sign-in first; the words pass the plain-words and
      readability tests; screenshots at 390 and 1280 (signed in, signed out, no longer waiting).

## Failure modes
- The database can't be read: `503 unavailable`, nothing decided; the page (slice 2) says it can't
  be read and offers Try again.
- A decision or withdrawal (an edit, a closed posting) lands between the read and the decide: the
  Gate's own transaction refuses it (`409 already_decided` or `404 not_pending`).
- Signed out: `401`; the page asks for the existing passkey sign-in (slice 2).

## Observability
The `api.request` span gains `northstar.approve.via` (`approve_page`) and
`northstar.approve.outcome` (`approved`, `not_pending`, `missing_package`, `already_decided`,
`unavailable`). The decision is the Gate's own `approval.decided` event, as from the Queue.

## Out of scope
Approving replies, answers or prep plans from a notification (only behind Paul's opt-in, a later
decision); a phone reaching the app (Paul: computer only for now).

## Open questions
None: Paul answered them on 2026-12-03 (#646).
