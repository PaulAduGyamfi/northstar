# NS-506: Catch employer attribution in public application examples

Status: local review
Requirements: NFR-SEC-005 and the public repository rule
Rules that apply: ADR-0011, synthetic fixtures only

## Why
An employer linked to a form diagnostic can identify a job search without matching any
name in the personal denylist. Storing a list of application targets would itself add risk.

## Behavior
Use the existing commit check to flag specific attribution patterns in docs and specs.
Report only the file, line and suggested remedy. Preserve vendor and technical references.

## Acceptance criteria
- [x] Synthetic examples cover direct attribution, wrapped diagnostics and specific posting IDs.
- [x] Vendor labels, technical references and placeholder IDs pass. Existing checks still run.
- [x] Check the cleaned tree and compare the result against pre-cleanup docs.

## Failure modes
This heuristic can miss new phrasing. A reviewer still checks for personal links and
identifiers. Clarify a flagged example by describing the form or using an ID placeholder.

## Observability
Local and CI findings contain no matched text.

## Out of scope
Changing hook configuration, collecting employer names, scanning Git history on commit.

## Open questions
None.
