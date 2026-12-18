# NS-526: Make the Oracle site browser test stable

Status: done (autonomous lane). Parent: #1257. Issue: #1305.
Rules that apply: AGENTS.md "Tests and evals" (never loosen an assertion), ADR-0078 (the Oracle
driver is frozen: test files only), `.claude/rules/tests.md`.

## Why
CI's `build` failed once on PR #1296, which changed only docs. The test
`packages/gateways` `oracle-site.test.ts` > "never chooses between a posting action and a
different action" hit Vitest's 5 s timeout. A re-run passed, and main was green on the same code.

## Cause
The test is bound by browser round trips, not by a fixed wait, slow setup or shared state:
- **The driver's search.** When a posting shows two different actions, the driver's `view()`
  searches 30 times (`VIEW_TRIES`) for one unique action. Each search is about eight browser
  calls: two page reads, two button counts, and the binding and text of the buttons.
- **The test's fake page.** It stubs `waitForTimeout`, so the driver's 15 s of waiting takes no
  time. The 240 round trips remain, and the test needs the whole search to show that nothing is
  pressed.
- **Counted, not guessed.** A temporary instrumented copy counted 240 browser calls and 29 stubbed
  waits in 802 ms on a quiet machine.
- **Under load.** The test slows more than any other test here running on the default budget:
  - 1.4 s with a busy loop on every CPU;
  - 2.1 s with four copies of the file at once (four Chromiums) beside those loops;
  - over 5 s in CI, which runs many browser test files in parallel.
- **The rest of the file.** Eight of its 14 tests, and its browser start, already use the file's
  60 s budget. Two of the other six use the driver's real 500 ms waits: "closes the notice and
  never presses its own Agree" (about 1.8 s under load) and "opens an asynchronously rendered
  Apply Now once" (about 1.3 s). Each has at least 1 s of fixed waiting and is about as close to 5 s
  under CI load. That is why the budget covers the whole suite, not only the failing test. The
  other four drive Chromium for 0.1 to 1 s.

The search can't be shortened without changing the frozen driver. Fewer polls would also stop the
test proving the driver never presses an ambiguous action.

## Behavior
- The file's real-browser suite takes the file's `TIMEOUT_MS` (60 s) for every test, as a
  `describe` option. A comment gives the measured reason.
- Assertions, the driver and the other files are unchanged.

## Acceptance criteria
- [x] No assertion removed or loosened. Only `oracle-site.test.ts` changes.
- [x] The file passes 20 times in a row under full CPU load (a busy loop per CPU): 20 of 20, the
      posting-action test at most 1.6 s.
- [x] `/verify` passes in `packages/gateways`: lint, typecheck and 72 files, 1,443 tests.

## Failure modes
None at run time: test-only.

## Observability
None.

## Out of scope
The Oracle driver (ADR-0078), and other test files.

## Open questions
None.
