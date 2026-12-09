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

## Slice 2: every packages/db file (after #775's first CI run)
The first CI run of this branch timed out in a fourth file, `tenant.test.ts`: any file starting a
database per test can pass the limit on a busy runner. So `packages/db`'s own tests now share one
database per file by default:
- `vitest.config.ts` adds a setup file (`src/test/share-db-setup.ts`) that calls
  `shareTestDbPerFile()` and closes the shared database after each file's last test.
- `createTestDb()` then returns that file's one database, reset first; its `close` does nothing.
  Other packages' tests (which don't load the setup file) keep a fresh database per call.
- The reset also undoes a test's `SET ROLE` first (`reset session authorization`, `reset role`).
- A test can change the database itself, not just its rows: `app-role.test.ts` grants and switches
  roles, `transition-application.test.ts` adds a trigger, `migration-state.test.ts` drops a
  function. So after each reset `createTestDb` compares a fingerprint of the structure (tables,
  columns, constraints, triggers and whether each is on, functions, roles, memberships, grants, the
  current user) with the one taken when the database started. If they differ, it closes that
  database and starts a fresh one for the next test.
- The one test that closes its database on purpose to make a write fail (`thesis.test.ts`) uses
  `createIsolatedTestDb()`, always a fresh database of its own. No assertion changes.
- Tests: every call in a file gets the same database, emptied; a schema change leads to a fresh one.
- Full suite locally: 1452 tests, 426 s → 205 s; shuffled (seed 11), 1453 of 1453 pass.

## Decision made without Paul: growth settings' order (after the third CI run)
A warm shared database writes faster, and PGlite's clock ticks once a millisecond, so two
`setGrowthSettings` calls could share a `created_at` and `readGrowthSettings` then picked the
newest by a random id (`growth.test.ts` failed on CI). Not a test change: the write now stores
each row strictly after the candidate's newest (`greatest(now(), max + 1 ms)`), so the last save
always wins, with a test that saves five times in one transaction. No migration; the title said
"no app code", and this is the one exception.

## Measured (locally)
- The three files: 56 s on `main`, 19.6 s with this change (139 tests, all passing).
- A reset takes about 100 ms, against 500–850 ms to start a database.

## Acceptance
- [x] The three files pass with one database each; no timeout raised, no test skipped or loosened.
- [x] The reset leaves what a fresh database would: empty tables, counters at their start, no
  session settings, guards on.
- [x] Slice 2: every `packages/db` test file shares one database; a test that changes the schema,
  roles or grants gets a fresh one for the next test.
- [x] CI's `build` passes on this PR (then #766 is re-run).

## Not done
Other packages' tests still start a database per call; none times out today.
