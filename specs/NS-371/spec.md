# NS-371: One checklist of the things only Paul can do

Issue: #790 (Parent: #493). Docs only: no code, no migration.

## Goal

Most open issues now wait on Paul: recordings, labels, a manual try, decisions. Put them in one
plain checklist in `docs/runbooks/beta.md`, under a new heading, "Things only you can do".

## What each item gives

- The issue, where there is one.
- What Paul has to do.
- The exact command or page.
- Roughly how long it takes.

## Order

Steps that make Northstar sturdier come first: the browser path, the Gmail and Calendar
connection, re-baselines so the eval cost gate starts (#724), the two-column case (#133), the
reply case (#394) and the Pre-fill try (#161). The orchestrator asked for this order, after Paul's
"robustness before add-ons". New work (#76, #568), decisions and labels follow. Items not needed
for the beta come last.

## Rules that apply

- Commands must run as written. Every label must exist in the app, and every issue must be open
  and still waiting on Paul.
- Real data never goes in an issue or a recording. Private eval labels stay in
  `evals/**/private/`.
- The headings the app links to must not change (`apps/web/src/setup-guide.test.ts`).

## Done when

The section exists, the setup-guide test passes and `checks` is green.
