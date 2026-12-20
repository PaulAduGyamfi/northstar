# NS-598: Remove ADR-0003 and the rules against spoofing

Parent: #794. Issue: #1523. Requirements: NFR-TOS-002 (removed). ADR-0099.

## Problem

Paul's instruction (2026-12-20): "remove adr-003 and snything forbiding spoofing". Asked how
much of ADR-0003 to lift, Paul chose "Delete ADR-0003 entirely".

## Change (documents only)

- `docs/adr/0003-sourcing-and-automation-boundaries.md` is deleted. ADR-0099 records why, in
  Paul's words, and what still stands under other records.
- The bans it stated are taken out of AGENTS.md, `docs/00-vision.md`, NFR-TOS-002, requirements
  01, 03 and 15, and `.claude/rules/gateways.md`. Lines about LinkedIn now cite ADR-0077.
- ADR-0098 (Proposed) no longer cites ADR-0003.

## Limits

- No code changes. Nothing solves a check, hides automation or crawls in the background after
  this. Each of those is a ticket of its own.
- The LinkedIn ADRs, the sources' terms status, the by-hand sites, the proxy and the Gate are
  untouched.
- `.claude/agents/security-reviewer.md` is not edited (harness; Paul's).
- Citations of ADR-0003 in code comments, specs and accepted ADRs stay as history.

## Tests

None: documents only. The checks still run in CI.

## Merge

Not an autonomous-lane merge: it removes a product rule, and CI stays red until Paul changes the
one line of `.claude/hooks/test-hooks.sh` that names the deleted file. Paul merges.
