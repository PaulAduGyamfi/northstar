# NS-500: Sync docs with the tiered models and the headless freeze, and list ADRs for acceptance

Status: draft
Requirements: none new (docs drift; ADR-0076, ADR-0077, ADR-0078, NS-479, NS-480, NS-484, NS-486, NS-488)
Rules that apply: AGENTS.md "Keep this file current", ADR-0016 (autonomous lane), NS-484 (no source names in user-facing copy)

## Why
Parent #1257: Paul's re-audit found docs that no longer match what ships: the cost model still
says Opus only, the beta runbook and README still describe headless sending and LinkedIn badges
that were frozen or removed, and the acceptance batch lacks the two newest ADRs.

## Behavior
Docs only. No code, test, ADR status or setting changes.

1. `docs/cost-model.md` matches ADR-0076 and NS-480: Haiku 5.5 with both rate cards, the routes
   that moved to small or mid, and a tiered monthly estimate from each eval baseline's cost.
2. `docs/runbooks/beta.md` matches ADR-0078 and NS-488 (no headless sending on other career
   sites, Workday, Oracle or Workable; SmartRecruiters' line corrected), names only the routes
   still without a recorded cost baseline, and drops the ask to test Workday headless account
   creation.
3. `README.md` drops the LinkedIn badge and source-filter mentions removed by NS-484/486 and the
   frozen Oracle and Workable claims; its raw ticket notes move word for word to `docs/history/`.
4. `docs/open-questions.md` Q-18 records NS-479's plain-email setting.
5. `PRODUCT.md` names the nav as Activity, Jobs, Applications, Review, Inbox.
6. `docs/adr/acceptance-batch-2026-12.md` adds ADR-0077 and ADR-0078 and re-checks every row
   against current status lines.

## Acceptance criteria
- [ ] `grep -n "no automatic Haiku" docs/cost-model.md` finds nothing.
- [ ] The moved ticket notes appear in `docs/history/` byte for byte, and not in README.
- [ ] Every ADR listed in the batch still has a Proposed or missing status line.
- [ ] `git diff --stat origin/main` touches only docs and this spec; no ADR file changes.
- [ ] `apps/web` `src/setup-guide.test.ts` still passes (runbook headings).

## Failure modes
None at runtime: docs only.

## Observability
None.

## Out of scope
Changing any ADR's status, AGENTS.md prose, code or user-facing copy.

## Open questions
None.
