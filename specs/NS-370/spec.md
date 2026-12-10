# NS-370: Make packages/db test setup cheap so no hook nears the 10 s limit on CI

Status: draft (autonomous lane, ADR-0016; issue #788, parent #772)
Requirements: none (test infrastructure). Rules: ADR-0012, `.claude/rules/tests.md`, `.claude/rules/db.md`

## Why
After NS-368 (#775), `packages/db` test setup hooks still time out at 10 s on CI on some runs
(`answer-draft.test.ts`, `profile.test.ts`, `tenant.test.ts`), each costing a re-run and blocking
merges. The failing test is the first in its file.

## Findings (measured on a 4-core machine like CI's runners)
- Locally, a hook that reuses the file's database costs about 90 ms (truncate about 70 ms, the
  structure check about 20 ms).
- The first hook of each file starts PGlite from the migrated snapshot: about 0.6–0.8 s locally,
  hidden in the first query (the WebAssembly start and the data directory load).
- The snapshot is a 67 MB uncompressed tar, 32 MB of it two empty WAL segments, and every test file
  reads and unpacks it.
- Running `packages/db` alone, each file's first hook (the PGlite start) took a median of 973 ms
  (p95 1,205 ms, max 1,396 ms over 106 files), while later hooks took a median of 123 ms. Across
  all hooks, p95 was 1,060 ms and the max 1,547 ms. On CI every package's tests run at once and
  the API, worker and gateways tests start a fresh PGlite per test, so CPU is shared about five
  ways. A 1 s start in the first hook then reaches 10 s, which is why the failing test was the
  first of its file each time. A run of every package's tests at once here was killed for memory
  (exit 137) before it finished.
- Only three tests change the structure (`migration-state`, `test-db-reset`,
  `transition-application`), so a mid-file restart is rare.
- Cheaper starts don't help much. Precompiling the engine and its files saved about 150 ms of a
  600 ms start, and a gzipped snapshot (8.6 MB) started slower (616 ms against 443 ms).

## Behavior
- `startSharedTestDb()` (`src/test/pglite.ts`) starts the file's shared database once.
  `src/test/share-db-setup.ts` awaits it while the setup file loads. Loading a setup file is not
  a hook, so the start runs outside Vitest's 10 s hook limit, the way `global-setup.ts` already
  moved the migrations out. The first test's `createTestDb()` then only empties the tables.
- `sharedTestDbStarts()` counts the file's starts, for the test that holds this in place.
- A test that changed the structure still makes the next `createTestDb()` start a fresh database.
  Only three tests do that, and those restarts are measured below.
- No timeout is raised, no test is skipped, no assertion is loosened, and there is no migration.

## Trade-offs and what remains
- The setup file runs for every test file. So the 5 files that never use a database still pay a
  start, and the 4 that make their own (`approval`, `generic-package-approval`,
  `package-approval` and `thesis`) hold two at once. That is 9 of 113 files, which costs a little
  CPU and memory on CI. Moving those files to `createTestDb` is a later clean-up.
- Two tests change the structure on purpose (`migration-state` drops a function,
  `transition-application` adds a trigger). The `beforeEach` that follows each one still starts a
  fresh PGlite inside the hook. Those two hooks are the remaining risk. They measured at most
  855 ms here, with two other packages' tests running at the same time.

## Result (same machine, the db tests with the gateways and worker tests running alongside)
Every `createTestDb()` call: median 139 ms, p95 338 ms, p99 453 ms, max 855 ms (1,306 calls).
The max is a first-query warm-up or a restart after a structural test. Before the change, with db
running alone, p95 was 1,060 ms and the max 1,547 ms, and every file's first hook took about 1 s.

## Acceptance criteria
- [x] Measured cause written in the PR.
- [x] No `packages/db` hook near 10 s under load (max 855 ms with two other packages' tests running).
- [x] A test fails if the start moves back into a hook (`test-db-start.test.ts`).
- [ ] `checks` green on the PR.
