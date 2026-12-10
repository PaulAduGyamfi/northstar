# NS-264: the command guard sees shell flags joined with -c

Status: in progress (autonomous lane, ADR-0016)
Issue: #381 (titled NS-262; Paul renumbered it NS-264 on the issue). Parent: #39
Rules that apply: ADR-0016, AGENTS.md "Never" (harness hooks change only with Paul's OK),
`.claude/hooks/guard-bash.sh`'s NS-132 tokenizer

## Paul's approval
The orchestrator relayed Paul's standing words on 2026-12-10: "I approve all bash commands and
anything that needs approval". The edit hook still asks him in the session before a hook file
changes. This change only tightens the guard; it never lets through anything it blocked before.

## Why
The NS-132 security review found that `runs()` reads a shell's script only when `-c` is its own
word. These pass today for `gh pr|issue|run`, `git push` and `docker` alike:
`bash -lc '…'`, `bash -xc`, `sh -ec`, `busybox sh -c '…'`, `script -c "…"`, `env -S "…"`.
They don't reach GitHub (only `excludedCommands` prefixes leave the sandbox), but they are a hole
in the seatbelt.

## Behavior
- After a shell's name, any short-flag group holding `c` (`-c`, `-lc`, `-xc`, `-ec`) or fish's
  `--command` / `--command=…` marks a script. Every later word of that command (up to the next
  operator) is scanned as a script, so where the script sits among the arguments doesn't matter.
- More shells: `ash`, `mksh`, `yash`, `posh`, `rbash`, `csh`, `tcsh`.
- `busybox` is a wrapper, so `busybox sh -c` is a shell in command position (and a heredoc fed to
  `busybox sh` is scanned).
- `script` with a `c` flag group or `--command` scans its later words the same way.
- `env -S STR`, `-S`STR, a flag group ending in `S` (`-iS`) and `--split-string[=STR]` scan STR as
  a command line (env's `\_` read as a space); a backslash or `$` left in it fails closed on any
  guarded word it mentions.
- Self-tests in `test-hooks.sh` for each spelling, plus passes for harmless uses.

## Acceptance criteria
- [x] Each spelling in the issue blocks `gh pr view`, `git push` and `docker compose` as it does
      for `bash -c` (self-tests).
- [x] `bash -lc 'echo hi'`, `script -qc 'ls' /dev/null` and `env -S 'echo hi'` still pass.
- [x] Every existing self-test still passes.
