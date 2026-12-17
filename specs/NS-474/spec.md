# NS-474: List shipped ADRs for acceptance and fix runbook drift

Status: draft
Requirements: none new (documentation only). Parent: #1191.
Rules that apply: ADR-0016 (autonomous lane; accepted ADRs need Paul), AGENTS.md "Keep this file
current" (README and runbook match the code).

## Why
Many ADRs describe code that has shipped but still read "Proposed", and their status lines come in
several formats. Paul wants one list he can accept in a single pass. The setup guide and README have
also drifted from the code.

## Behavior
- `docs/adr/acceptance-batch-2026-12.md`:
  - counts every ADR by its status, whatever the format of the status line;
  - lists each Proposed ADR (and each with no status line) with whether its code is merged, citing
    the PR or the file;
  - leaves every ADR's own status line unchanged: accepting them is Paul's.
- `docs/runbooks/beta.md` and `README.md` match the code: commands that exist, page names as the
  app shows them, and no settings that no longer exist. Each fix cites the file it matches (in the
  PR body).

## Acceptance criteria
- [ ] The batch file's counts add up to the number of ADR files in `docs/adr/` (the batch file
  itself excluded).
- [ ] Every Proposed or status-less ADR is listed with its merge evidence.
- [ ] No file in `docs/adr/` other than the new batch file is changed (`git diff --stat`).
- [ ] Each runbook and README fix names the file it was checked against.
- [ ] `setup-guide.test.ts` (headings the web app links to) still passes.

## Failure modes
Documentation only: no runtime dependency.

## Observability
None.

## Out of scope
Changing any ADR's status, AGENTS.md prose (NS-471 is shrinking it), migrations, code changes.

## Open questions
- An ADR with no status line at all is listed as "no status line" for Paul to decide, not guessed.
