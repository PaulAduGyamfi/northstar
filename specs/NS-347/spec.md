# NS-347: Move the first Gate filing into test setup

Status: implemented
Requirements: RPL-001, RPL-004
Rules that apply: ADR-0011, `.claude/rules/tests.md`, issue #681 (parent #493)

## Why

A cold PGlite Gate filing ran past the five-second test budget on CI for #674. The
next run passed. PGlite already opens in a setup hook with an existing 30-second
budget, but the first filing still ran within the test body.

## Behavior

The nudge and graded recruiter reply tests file their synthetic draft in the
per-test setup hook. Each test reads its own stored draft and checks the same
stored status, body, and recipient. The independent-work fixture already seeds its
rows in setup, and the voice tests exercise separate write paths.

## Acceptance criteria

- [x] The first Gate filing in each reply test uses the existing setup hook budget.
- [x] Both tests check the same outcomes, and timeout settings stay as they were.
- [x] All 772 tests in the profile suite pass.

## Failure modes

A filing failure still fails the test. A failure to build a synthetic reply fails
the setup hook before a filing can happen.

## Observability

The test runner reports setup and assertion failures. This changes no application
events or spans.

## Out of scope

Production filing behavior and other test timeouts.

## Open questions

None.
