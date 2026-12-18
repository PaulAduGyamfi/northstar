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
- Migrations create 145 tables; `0185_snapshot.json` described 136. The nine missing were
  `application_answer` (0173), `github_project_snapshot` (0175), `growth_work_sample` and
  `growth_work_sample_removal` (0176), and `growth_course`, `growth_course_section`,
  `growth_learned_skill` (0165), `growth_ai_project` (0166) and `growth_ai_project_removal` (0167).
  The last five had schema files (`udemy-schema.ts`, `ai-project-schema.ts`) that
  `drizzle.config.ts` didn't list; the first four had none.
- `db:generate` on `main` (in a scratch copy, after building `@northstar/domain` as the script
  does) printed "No schema changes": drizzle-kit compares the schema files with the snapshot, and
  the nine were in neither, so nothing destructive was pending. The risk was the next change:
  listing a schema file for one of them would have made `db:generate` write a `CREATE TABLE` for a
  table that already exists.

## The fix
- `src/application-answer-schema.ts`, `src/github-project-schema.ts` and `src/work-sample-schema.ts`
  declare the four tables as their migrations create them. Those migrations named no constraint,
  so each constraint carries the name Postgres gave it (`<table>_<column>_check`, `_key`, `_fkey`,
  `_pkey`), and the two `position DESC` indexes are `DESC NULLS FIRST`, Postgres's default for
  `DESC`. `growth_ai_project_removal`'s primary and foreign key take Postgres's names the same way.
- `drizzle.config.ts` lists the five schema files.
- The nine tables' entries are added to `0185_snapshot.json` (its id and prevId unchanged): they
  are the entries `db:generate` wrote for them in the scratch copy, whose SQL matched migrations
  0165–0176 table for table. With them, `db:generate` prints "No schema changes". No migration is
  added and the database doesn't change.
- `snapshot-coverage.test.ts` fails when a migrated database has a table the newest snapshot
  doesn't describe, or the other way round.
- `.gitignore` refuses root shell histories and rc files, `.gitconfig`, `.git-credentials`,
  `.mcp.json`, other credential files a tool can drop there (`.config/`, `.claude.json`, `.netrc`,
  `.pgpass`, the psql and sqlite histories, `.docker/`, `.npm/`, `.pypirc`, `.yarnrc` and the like),
  and the `.idea`, `.vscode`, `.fleet`, `.cursor` and `.history` folders, anchored at
  the root so tracked dotfiles (`.npmrc`, `.nvmrc`) stay.

## Decisions made without Paul
- The committed snapshot `0185_snapshot.json` is edited, which is metadata only, instead of adding
  a migration. A snapshot-only migration would still be a journal entry Postgres runs.
