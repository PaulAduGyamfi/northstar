# NS-539: Renumber the second ADR-0080, accept 0079 and it, mark 0068–0070 superseded

Status: done
Requirements: none (decision records)
Rules that apply: ADR-0016 (an accepted ADR needs Paul's own word)

## Why
Parent #1257, leftovers from NS-535 (#1352). Two ADRs carried 0080; 0079 and the label-fill ADR
were written after the batch; ADR-0077 supersedes 0068 and parts of 0069 and 0070. On 2026-12-18
Paul confirmed in the agent's session: "Yes, accept both" (0079 and the label-fill ADR) and "Yes,
mark them" (0068–0070).

## Behavior
Docs only.
- The label-fill ADR is renumbered to ADR-0086 (0082 is skipped, since ADR-0083 quotes it; 0084 and 0085 are
  reserved for other ADRs), and every reference that meant it now says 0086.
- ADR-0079 and ADR-0086 read Accepted.
- 0068 reads Superseded by 0077; 0069 and 0070 read partly superseded.
- The batch record and runbook step 8 match. ADR-0008 stays Proposed.

## Acceptance criteria
- [x] One file per ADR number, except the known 0072/0072a.
- [x] No reference to the old label-fill file name remains.
- [x] The counts in the batch record match a fresh count of every status line.
- [x] `apps/web` `src/setup-guide.test.ts` passes.

## Out of scope
ADR-0008.
