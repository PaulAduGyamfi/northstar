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

## Behavior
This ticket is the decision only. It writes ADR-0041 (Proposed), which amends ADR-0032 items 4
and 7. No code changes until Paul accepts it. The build slices it lists are later tickets.

## Acceptance criteria
- [ ] `docs/adr/0041-approve-an-application-from-its-notification.md` exists in the house
      format, with status Proposed. It says:
  - which request a tap may approve;
  - what proves it is Paul on that device;
  - the undo window;
  - which kinds may have the action;
  - how the resume is reachable before approving;
  - the threat model;
  - the build slices.
- [ ] ADR-0032 is not edited. It is Proposed, but this record amends it, so the record names the
      items it changes.
- [ ] AGENTS.md mentions the record under Web push.

## Failure modes
None at run time: no code changes.

## Observability
None: no code changes.

## Out of scope
Building it (slices in the ADR); approving replies, answers or prep plans from a notification
(only behind Paul's opt-in, a later decision).

## Open questions
Whether Paul wants a fresh session alone to be enough on a device he already signed in on, or a
passkey every time. The ADR recommends a passkey every time and keeps the session option as an
alternative for him to pick.
