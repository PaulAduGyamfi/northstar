# NS-374: AGENTS.md names the playwright-core version in use

Status: done

## Why

Dependabot's npm group PR #959 moved `playwright-core` from 1.63.0 to 1.65.1 in
`packages/gateways` and `apps/worker`. AGENTS.md still named `playwright-core@1.63.0` as the
version the browser driver uses. A stale rule is a bug (AGENTS.md, "Keep this file current").

## Change

- AGENTS.md: the browser driver line now says ADR-0028 chose 1.63.0 and the repo has used 1.65.1
  since #959.

## Not changed

- ADR-0028 and ADR-0034 are accepted ADRs and stay as written: they record the choice made then.
- Older specs (NS-142, NS-332) are records of their tickets.

## Acceptance

- [x] No line of AGENTS.md names 1.63.0 as the version in use.
