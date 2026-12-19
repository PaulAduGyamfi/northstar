# NS-544: Give funnel's database tests the shared test database so status.test.ts stops timing out

Status: built
Issue: #1380 (Parent: #1257). Main's `checks` was red.
Rules that apply: `.claude/rules/db.md` (PGlite tests, NS-368), AGENTS.md (never raise a timeout or
loosen an assertion to get green)

## Why
`packages/funnel`'s `status.test.ts` › "recovers an old tagged post-submit stop after a Gmail
outage without a model or a second send" timed out at 5 s on main's CI. The runs were 50406263970
(135e7a0a), 50411389122 (ac7d5dc5) and 50416150008 (2dbb66eb).

## Findings
- **Not a regression.** The test file last changed in #1146, and main also passed in between at
  f36f4765.
- **CI time:** on every passing main run that day the test took 9.5–16.7 s on CI (hook included),
  about twice its neighbours. It is one long PGlite flow: an approval, a claim, a stopped
  submission and five status passes. It fails when the runner is busiest.
- **Local time:** about 1.15 s alone. The time is cold queries on a fresh PGlite per test, under
  runner load.
- **Earlier fix:** `packages/pipeline` had the same failure and was fixed in #794's health pass by
  `@northstar/db`'s shared test database. `packages/funnel` didn't have it.

## Change
`packages/funnel/vitest.config.ts` gets pipeline's settings:
- `setupFiles: ["../db/dist/test/share-db-setup.js"]`: one PGlite per test file, emptied before
  each `createTestDb()`;
- `maxWorkers: "50%"`.

The `hookTimeout` comment is reworded to match (value unchanged), and `.claude/rules/db.md`'s
NS-368 paragraph names `packages/funnel` beside `packages/pipeline`.

No timeout is raised and no assertion changes. The setup file loads for all 25 test files, so
the 19 without database tests also start a PGlite, outside every hook: setup is most of the
run's wall time, the same trade pipeline made. No requirement ID applies (test infrastructure).

## Measured (local, `status.test.ts`)
| | Old (fresh PGlite per test) | New (shared) |
|---|---|---|
| The timed-out test | 1,128 ms | 514 ms |
| A verified rejection closes… | 574 ms | 188 ms |
| A verified link stored before NS-335… | 501 ms | 160 ms |
| File duration | 13.0 s | 10.8 s |

## Acceptance criteria
- [x] The funnel suite passes with the shared database (25 files, 354 tests).
- [x] No timeout raised, no assertion changed.
- [ ] Main's `checks` is green after merge.

## Out of scope
Other packages' database tests (api, worker, profile, sources) still open a PGlite per test. They
can move to the shared database the same way if they start timing out.
