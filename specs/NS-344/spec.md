# NS-344: beta:check warns when WORKER_CHROMIUM_PATH names a headless shell

Status: done
Requirements: APPLY-008
Rules that apply: ADR-0042, `.claude/rules/worker.md` (the setup check)
Parent: #560 (issue #668)

## Why
The general filler (NS-316 slice 7c) needs full Chromium: Playwright's headless shell ignores
`--webrtc-ip-handling-policy`, so every general-filler session there is refused (`UnsafeBrowser`,
a `driver_error` handoff). Paul would only find out at submit time. The setup check should tell him
before.

## Behavior
- `gatherFacts` adds one flag, `chromiumHeadlessShell`: true when `WORKER_CHROMIUM_PATH` (as the
  worker's config read it) names Playwright's headless shell, ignoring case: `headless-shell` or `headless_shell` (the
  `chrome-headless-shell` binary, the `chromium_headless_shell-<rev>` folder and its symlink, the older
  `headless_shell` binary). It reads the path's
  text only: it never runs, opens or checks the file.
- `checkItems` then adds one "to do" line in plain words, with its fix: use a full Chromium.
  A "to do" never fails the check.
- No line when no path is set or the path is a full browser.

## Acceptance criteria
- [x] A headless-shell path gives the line and its fix, and the check doesn't fail (`check.test.ts`).
- [x] A full Chromium path gives no such line.
- [x] The report never prints the path.

## Failure modes
None new: the flag is computed from the config already read; a bad path is the config's own error.

## Observability
None: the check prints to Paul's terminal only.

## Out of scope
Telling a headless shell apart by running it, or any other browser check (#667 handles a browser
that won't close).
