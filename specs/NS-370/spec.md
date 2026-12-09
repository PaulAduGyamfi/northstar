# NS-370: Make packages/db test setup cheap so no hook nears the 10 s limit on CI

Status: draft (autonomous lane, ADR-0016; issue #788, parent #772)
Requirements: none (test infrastructure). Rules: ADR-0012, `.claude/rules/tests.md`, `.claude/rules/db.md`

## Why
After NS-368 (#775), `packages/db` test setup hooks still time out at 10 s on CI on some runs
(`answer-draft.test.ts`, `profile.test.ts`, `tenant.test.ts`), each costing a re-run and blocking
merges. The failing test is the first in its file.

## Findings (measured; filled in as they come)
- Locally, a hook that reuses the file's database costs about 90 ms (truncate about 70 ms, the
  structure check about 20 ms).
- The first hook of each file starts PGlite from the migrated snapshot: about 0.6–0.8 s locally,
  hidden in the first query (the WebAssembly start and the data directory load).
- The snapshot is a 67 MB uncompressed tar, 32 MB of it two empty WAL segments, and every test file
  reads and unpacks it.

## Behavior
To be set by the measurements. No timeout is raised, no test skipped, no assertion loosened, no
migration.

## Acceptance criteria
- [ ] Measured cause written in the PR.
- [ ] No `packages/db` hook near 10 s under a local run of every package's tests at once.
- [ ] `checks` green on the PR.
