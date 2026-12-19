# Restore GitHub project sync after a normal startup

GRW-005, DNA-004, RES-011 · ADR-0012, ADR-0065

## Problem

The migration count can be current while a project table is absent. Normal startup
then succeeds, but GitHub project history or saving a snapshot fails. Running the
same version again leaves the table missing.

## Repair

- Use a new owner migration to create only absent project, removal and GitHub
  snapshot tables. Keep the constraints and append-only guards from 0166, 0167
  and 0175. Apply the existing grant policy after installing the triggers.
- Leave existing tables, rows and migration records in place. Never replay a
  user action, restore a removed project or guess at missing historical values.
- Keep the existing missing-table error compatible. Give missing columns and
  functions separate messages without returning SQL, URLs or database details.

## Verification

In an isolated database with a complete journal, reproduce both history and
save failures. Verify sync as the app role after repair, repeat the repair and
sync, and verify notes, removal decisions, stable snapshot IDs and guards.
The normal migration transaction rolls back on failure. Existing nonconforming
tables and missing migration records require separate diagnosis.

## Skills from sources and chart display

CPG-001, DNA-001, DNA-004, GRW-005, GRW-009 · ADR-0004, ADR-0065, ADR-0066

- Recognize additional languages and specific tool files in existing attributed
  public commit reads. Keep snapshots compatible and private. Exclude forks,
  merges, removed or generated files, URLs, repository stats and unattributed
  code. No new GitHub request or permission.
- Find explicit resume skill list omissions with the original wording and rerun
  provenance validation. For work samples, suggest skills from a note or bounded
  local upload, keep only selections on save, and discard document content.
- Combine current source names, cited lines, approved story actions and Grow
  evidence in a session-only skill list. Show each source label. Use supported
  evidence for direction matches without changing report weights, promoting
  self-reports to resume facts or disclosing original lines.
- Keep the Job requirements chart on its existing count scale. Use fixed-width
  bars with proportionate heights aligned to employer slots on narrow and wide
  screens. Verify mouse, keyboard and paging behavior with sample jobs.
