# NS-400: Start the worker's stale-sweep loop-pass test database outside the 5 s test limit

Status: approved (autonomous lane, ADR-0016; agent-filed, Parent: #794)
Requirements: none new (test reliability only)
Rules that apply: AGENTS.md "Tests and evals" (never loosen an assertion), ADR-0016

## Why
The worker test "records a stale-claim sweep pass as ran, on the real write path"
(`apps/worker/src/wiring.test.ts`) failed CI twice with "Test timed out in 5000ms". It opens its
PGlite inside the test body, so the database start counts against Vitest's 5 s test limit. Every
other database test in that file opens one in a `beforeEach`, which runs under the worker
config's `hookTimeout: 30_000`.

## Behavior
- That test's database opens in a `beforeEach` and closes in an `afterEach` of its own nested
  describe, like its neighbours. The assertion is unchanged.
- A new test reads `wiring.test.ts` itself and fails when any `createTestDb()` call sits in a
  test's own body rather than a `beforeEach` or `beforeAll`, so the mistake can't come back.

## Acceptance criteria
- [x] The stale-sweep test opens no database in its body; its `expect` is unchanged.
- [x] The new check fails on the old code (one body-level open) and passes on the new.
- [x] `turbo run lint typecheck test --filter=@northstar/worker` passes.

## Failure modes
None at run time: tests only.

## Observability
None.

## Out of scope
Other worker test files (none opens a database in a test body today) and the test timeout
itself.

## Open questions
None.
