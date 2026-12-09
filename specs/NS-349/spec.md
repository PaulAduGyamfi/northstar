# NS-349: Skip unused grant queries in database role tests

Status: implemented
Issue #694 (parent #493) · ADR-0011 and ADR-0016

## Why

Three main-branch CI runs timed out in the database role tests. The append-only and
row-lock tests read table and column grants even though their assertions never use them.

## Behavior

Extract the existing table catalog read from the grant reads. Use it in the append-only
and row-lock tests. The grant test still reads both sets of grants. The lock test still probes
every public table while acting as the app role.

## Acceptance criteria

The role suite and required GitHub checks pass. The test cases, assertions, SQL permission
probes and timeout settings stay unchanged.

## Out of scope

Application code, migrations, production privileges, shared setup and CI workflows.
