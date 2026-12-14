# NS-436 — Ashby browser submission regression

Issue #1053. Parent #794. Requirements APPLY-006, APPLY-008, RES-006.

Exercise a synthetic Ashby SPA through the real worker activities, preparation, stored candidate
choice, package approval, Chromium driver, resume upload, durable submission claim and timeline.
Only DNS, site responses and Temporal orchestration are fixtures. Requests never leave the fixture.

A delayed visible receipt stores proof and moves the application to Submitted. A network success
alone does neither. A visible invalid field after the press produces a fixed validation diagnostic;
a page with no such evidence remains explicitly unconfirmed. Both keep the recorded press and
existing no_confirmation handoff, so another workflow call cannot click Submit again.

## Plan and acceptance

1. Add a routed Ashby fixture and worker regressions for delayed receipt, visible invalid field,
   and ambiguous response; verify values, resume, claims, proof, timeline and repeat call counts.
2. Preserve visible validation evidence from the browser through the diagnostic record, with
   additive fixed outcome codes and a schema constraint migration. Explain those codes in the UI
   without claiming the application was rejected or safe to resend.
3. Run focused browser/database/domain/UI checks, independent code/security review, required CI,
   then merge the reviewed head. No real application is sent by these tests.

## Decisions made without Paul

The diagnostic distinction crosses driver, domain, database and display boundaries and adds fixed
codes to the stored trace constraint. The approval, submission claim and retry policies stay intact.
No runtime dependencies or data model holding arbitrary employer error text are introduced.
