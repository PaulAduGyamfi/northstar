# NS-562: Show the job site's answer on the application's page

Status: draft (claimed; the plan is being written and goes to Paul for approval before any build)
Issue: #1427 (`agent-filed`, Parent: #794)
Requirements: APPLY-006, APPLY-008, OBS-001
Rules that apply: ADR-0059, ADR-0088, ADR-0094 (Proposed), `.claude/rules/gateways.md`

## Why
After an unclear send on Ashby or hosted Lever, the application's page looks the same whether the
job site refused the application or took it. NS-553 prints the site's answer in the `pnpm start`
terminal; this puts the same answer, in fixed words, on the application's page.

The behavior, acceptance criteria and design follow once the code is mapped.
