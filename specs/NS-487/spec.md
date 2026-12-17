# NS-487: Show why fill-only's prepare stop waits when no question is left to answer

Status: in progress (issue to be filed by Paul)
Parent: #794 (found by NS-459's fill-only run on a Lever form, 2026-12-17)
Requirements: APPLY-004, OBS-001

## Why

After Paul filled every saved answer and every question the application page let him type,
fill-only still stopped a Lever job at prepare with `unmapped_required`, and its cause column was blank.
NS-463's cause (`questionsCause`) counts only the questions the page offers. A required field the
page lists but can't offer (its `unavailableReason`: `no_option`, `kind_mismatch`, `no_label` and
the like) wasn't counted. A failed read of the cause was blank too. So the row said nothing about
what still held the job, and nobody could tell a reading bug from a read failure.

## Behavior

- The cause also counts the required fields the application page lists but can't offer, by reason
  code: `unavailable:no_option=1,kind_mismatch=2`. It follows `missing:` and `type:` when those are
  there.
- A reason that isn't a plain lower-case code (`[a-z_]`, at most 32 characters) prints as `other`,
  so a label or locator can never reach the table.
- If the cause's own reads fail, the cause is `read_failed:<error class>` (`errorName`, never the
  message), never blank.
- Nothing else changes: same stages, the same reasons column, nothing pressed.

## Plan

1. `questionsCause(missing, toType, unavailable = [])` adds the counted codes (`countCodes`).
2. `stopCause(read)` runs the two page reads, builds the cause, and returns `read_failed` on a
   throw. The prepare port calls it instead of the inline `Promise.all(...).then`.
3. Tests in `fill-only.test.ts`: counted codes, a non-code becomes `other`, the page read feeds
   the cause, and a failed read is `read_failed`. Each fails without the change.
4. Note in `.claude/rules/worker.md` after NS-463's sentence.

## Out of scope

Fixing whichever Lever field is unavailable. The next fill-only run names its code, and that fix
gets its own ticket.
