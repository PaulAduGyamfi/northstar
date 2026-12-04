# NS-348: Separate database startup from package approval test fixtures

Status: draft
Issue #691 (parent #493) · ADR-0011 and ADR-0016

## Why

Two CI runs for #682 reached the existing 10-second hook limit in the database package
approval fixtures. Each fixture starts a new PGlite copy and writes the application and its
inputs inside one setup hook.

## Behavior

In both package approval test files, open the test database and run a readiness query in the
first setup hook. Seed the application and its inputs in the next hook. Each test starts from
its own migrated database copy and closes it afterward. Each hook uses the existing test
runner's budget.

## Acceptance criteria

- [ ] Both test files keep every test and assertion.
- [ ] The focused suites and the full database suite pass.
- [ ] The required GitHub checks pass.

## Out of scope

Production, schema, migrations, shared fixture helpers, Vitest configuration and CI workflows.
