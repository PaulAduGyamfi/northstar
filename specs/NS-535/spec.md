# NS-535: Accept the December ADR batch Paul approved

Status: done
Requirements: none (decision records)
Rules that apply: ADR-0016 (an accepted ADR needs Paul's own word)

## Why
Parent #1257. Paul approved the batch prepared in `docs/adr/acceptance-batch-2026-12.md` ("i
aprove allll", 2026-12-18). He confirmed it in the agent's session after auto mode refused a relayed
approval.

## Behavior
Docs only:
- Each ADR under "Ready to accept" now reads Accepted, with a line citing Paul's approval. The old
  status wording is kept after it.
- ADR-0045 reads Superseded by ADR-0058.
- ADR-0008 stays Proposed, since it is only partly built.
- The batch file records the outcome and the new counts.
- The beta runbook's step names what is still open.

## Acceptance criteria
- [ ] Every ADR in the batch's ready list starts its status with "Accepted by Paul on 2026-12-18".
- [ ] 0045 reads Superseded by 0058, and 0008 is unchanged.
- [ ] No already-accepted ADR is edited.
- [ ] `apps/web` `src/setup-guide.test.ts` passes.

## Failure modes
None: docs only.

## Observability
None.

## Out of scope
- 0068 and 0069's own status lines: they are accepted ADRs, so changing them asks Paul.
- 0079 and 0080, written after the batch.

## Open questions
None.
