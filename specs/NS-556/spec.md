# NS-556: Profile grade history and its chart

Status: done (autonomous lane): #1449, #1462
Parent: #1415 (NS-554, the grade) → #1327 → #1257 (workstream 5C) · Issue: #1418
Requirements: GRD-004 (07-profile-optimization); builds on GRD-001/002 (NS-554)
Rules that apply:
- AGENTS.md "Code decides": the grade stays `gradeProfile`'s plain code, no model;
- ADR-0012 (append-only), ADR-0016 (lane: this ticket holds the migration lane until it merges);
- `.claude/rules/db.md` (append-only triggers, the app role's grants, snapshot coverage),
  `.claude/rules/web.md` (Daylight, plain words, phone width, no raw dates).

## Why
The Profile grade (NS-554) shows only today's number. Paul wants to see whether his fixes are
working, which means seeing how the grade moved over time.

## Behavior
**Storage.** Migration 0198 adds `profile_grade_snapshot`, written only through
`saveProfileScan` (`profile-scan-write.ts`). Each time a scan is stored, the same transaction:
- reads each source's newest scan;
- grades them with `gradeProfile` (packages/domain);
- stores one snapshot row: the score, the letter and each part's points.

A snapshot holds codes and numbers only, never a finding's subject.

**Rules for the table:**
- **Append-only:** an `approval_reject_change` trigger, like the scans' own.
- **Candidate-scoped,** and tied to the scan that made it (a composite foreign key).
- **CHECKs:** each part is between 0 and its weight and the score equals their sum (so 0–100);
  the letter is A, B, C, D or F.
- **Repeats:** a scan that changes nothing still stores a row, because the history shows when
  Paul checked. The chart reads the rows as they are.

**Reading.** `readGradeHistory(db, candidateId)` gives the newest `MAX_GRADE_HISTORY` (100)
snapshots, oldest first. `GET /profile/grade/history` (session, read-only) answers them as
`{ at, score, letter }` only.

**The page.** The Profile grade page shows "How your grade changed":
- a line of the score over time, as a plain inline SVG with fixed axes 0–100 and no new
  dependency;
- the same points as a table under it, so the numbers are readable without the picture;
- dates in words (`calendarDay`);
- with fewer than two snapshots, a sentence instead of a chart.

## Slices (about 300 lines each)
1. **Storage.** Migration 0198, the schema file and snapshot coverage, the write in
   `saveProfileScan`, `readGradeHistory`, and tests.
2. **API and chart.** `GET /profile/grade/history`, and the chart and table on the page.

## Acceptance criteria
- [x] Storing a scan stores one snapshot whose score equals `gradeProfile` over the newest scans.
- [x] A snapshot can't be updated, deleted or truncated (triggers), and the app role's grants
  match (`app-role.test.ts`).
- [x] CHECKs refuse a score that isn't the sum of its parts, an unknown letter and a part over
  its weight.
- [x] History is candidate-scoped, capped and oldest first; the endpoint is session-only.
- [x] The chart has a table of the same points, dates in words, and no raw ISO date; it passes
  plain words and `no-sources`.
- [x] Reviewer and security-reviewer on each PR.

## Failure modes
- **A snapshot insert fails:** the scan's transaction fails with it, so the scan isn't half
  stored, and the API answers its usual bare 503.
- **History unreadable:** the page shows `Unreadable` for the chart alone; the grade and the
  forms still work.

## Observability
No new event: the scan's `profile.scanned` event and `profile.scan` span already mark each
change. The snapshot is the scan's derived state.

## Out of scope
- Correlating the grade with inbound recruiter volume (GRD-004's second half; REC-*): a follow-up.
- Back-filling snapshots for scans stored before this ticket. The history starts with the next
  scan.

## Decisions
- **Written with the scan, in its transaction,** not by a separate job. History can't miss a scan
  or record one that didn't store.
- **Part points stored as columns,** not JSON, so the database's CHECKs hold each one to its weight.
