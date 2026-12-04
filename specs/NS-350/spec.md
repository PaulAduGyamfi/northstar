# NS-350: Separate database startup from the approval test fixture

Status: implemented
Issue #698 (parent #493) · ADR-0011 and ADR-0016

## Why

Two CI runs timed out inside the same approval test's setup. Its single setup hook opens a fresh
PGlite database, creates a candidate, and pins the approval clock.

## Behavior

Open the database and run a readiness query in the first setup hook. Reset the trace capture,
create the candidate, and pin the same clock in the next hook. Each test still closes its own
database afterward and clears its package fixture.

## Acceptance criteria

All 54 approval tests and the required GitHub checks pass with the existing assertions,
fixtures, test isolation, and timeout settings.

## Out of scope

Production, schema, migrations, shared fixtures, test runner configuration, and CI workflows.
