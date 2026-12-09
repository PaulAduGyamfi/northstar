# NS-368: Fix the three packages/db tests whose setup hooks time out on CI

Issue: #772 (agent-filed, `Parent: #493`). Taken as a blocker exception on 2026-12-09: the timeout
fails `main` and every open PR's `build`.

## Problem
Three `packages/db` test files fail on most CI runs with `Hook timed out in 10000ms`, and pass on a
re-run: `approval.test.ts`, `package-approval.test.ts` and `generic-package-approval.test.ts`.

## Why the hooks are slow
Migrations already run once per test run (`global-setup.ts`). What each test still pays for is
starting a new PGlite from that snapshot: about 0.5–0.85 s on a quiet machine (measured locally:
compiling the WebAssembly takes about 25 ms when shared, so the cost is Postgres starting and
loading the data directory, not compilation). These three files are the biggest PGlite users
(139 tests between them), and CI runs every package's tests at once, so on a loaded runner one
start can pass 10 s.

## Change (no migration, no app code)
- `createReusableTestDb()` (`packages/db/src/test/pglite.ts`): one PGlite per test file, from the
  same snapshot, with a `reset` that returns it to the snapshot's state:
  - every `public` table truncated, with `restart identity` (the migrations insert no rows, so
    this is exactly a fresh database);
  - triggers held off for the truncate only (`session_replication_role = replica`), since the
    append-only guards refuse TRUNCATE;
  - `reset all` afterwards, even when the truncate fails, which clears the session's settings (the
    Gate's test clock) and puts `session_replication_role` back;
  - any table whose own triggers a test switched off (`ALTER TABLE … DISABLE TRIGGER`, a change to
    the table that neither TRUNCATE nor RESET ALL undoes) has them turned back on, so every guard
    fires again in the next test (security review).
- The three files open it in `beforeAll`, `reset` before each test and close it in `afterAll`.
  No test, assertion or time limit changes.
- `src/test-db-reset.test.ts` pins the reset:
  - tables empty;
  - identity counters back at their start;
  - the Gate's clock cleared;
  - an append-only guard still refusing an update after a reset, also after a test switched that
    table's triggers off;
  - a fresh database has no rows in any table, the assumption the truncate rests on.
- The one test that switches a table's triggers off turns them back on in a `finally`.

## Measured (locally)
- The three files: 56 s on `main`, 19.6 s with this change (139 tests, all passing).
- A reset takes about 100 ms, against 500–850 ms to start a database.

## Acceptance
- [x] The three files pass with one database each; no timeout raised, no test skipped or loosened.
- [x] The reset leaves what a fresh database would: empty tables, counters at their start, no
  session settings, guards on.
- [ ] CI's `build` passes on this PR (and then on #766, re-run).

## Not done
Other files still start a database per test. They don't time out today; moving them is the same
three-line change if one does.
