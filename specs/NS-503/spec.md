# NS-503: Check the database snapshot for missing tables, and ignore editor stub files

Status: draft
Requirements: none (hygiene, parent #1257, workstream 1)
Rules that apply: ADR-0012 (append-only tables), `.claude/rules/tests.md`

## Why
An audit found tables that the committed migrations create but that neither the Drizzle schema
files nor the newest snapshot describe. Left alone, the next `db:generate` could write a
migration that drops or recreates them. Separately, shell and editor stub files at the repo root
must never be staged in a public repo.

## Behavior
- Every table the migrations create is described by a `src/*-schema.ts` file that the Drizzle
  config lists, matching the SQL, so `db:generate` prints "No schema changes" (or the gap is
  written up here with why it can't be closed cleanly, and nothing is changed).
- No new migration that changes the database.
- `.gitignore` refuses root shell and IDE stub files (`.bashrc`, `.zshrc`, `.profile`,
  `.gitconfig`, `.idea/`, `.vscode/`, `.mcp.json` and similar).

## Acceptance criteria
- [ ] `db:generate` in a scratch copy of the branch prints "No schema changes", or the write-up
  below names each remaining difference.
- [ ] `git check-ignore` matches each listed stub at the root, and no tracked file is ignored.
- [ ] `packages/db` typecheck and tests pass.

## Failure modes
None at runtime: schema declarations and ignore rules only.

## Observability
None.

## Out of scope
Changing any table, adding a migration, other workstreams of #1257.

## Findings
(filled in by the audit)
