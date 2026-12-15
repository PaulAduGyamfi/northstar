# NS-451: Searchable preference choices across professions

Status: approved by user implementation request; plan reviewed by coordinating agent
Requirements: UX-017, UX-018, UX-019, SRC-017, MAT-001
Rules: ADR-0016; .claude/rules/web.md; Daylight tokens
Issue: #1099; Parent: #794

## Why
Pilot users struggle to enter titles and places as newline lists. Searchable suggestions and
removable chips make choices clear on phones and keyboards. Northstar is for all professions.

## Behavior
Job titles and places use local search suggestions, custom entry, and removable selected chips.
Titles cover multiple industries, without inference or automatic selection. Existing saved values
remain unchanged. Places retain geographic context, separate from remote/hybrid/on-site choices.
Saving is explicit with progress, result and failure feedback; failures retain the entered choices.

## Acceptance criteria
- [x] Broad industry titles and custom roles can be added, searched and removed.
- [x] Places retain their full meaning; saved selections are not silently broadened.
- [x] Keyboard arrows, Enter, Escape and Tab work; input composition does not select early.
- [x] Touch targets work at mobile widths; long labels wrap without overflow.
- [x] Saving and failure are visible; saved values survive reload and failed attempts retain edits.
- [ ] Targeted tests and full checks pass; independent review and green pinned merge.

## Plan and files
Add preference-suggestions helpers and tests, a reusable settings/jobs/preference-picker component
and scoped styles; integrate with job-form, update job-settings labels, README and web rules.
Inspect and adjust array validation only if necessary to preserve full place names safely.
Browser-test real component interactions using synthetic local fixtures, then workspace verification.

## Failure modes
Suggestion search is local and works without a third-party service. API errors leave draft choices
in the current page. A reload reads saved choices. No title or place is chosen without user action.

## Observability
Existing preference save and rescore events stay unchanged. UI states describe each save result.

## Out of scope
New geocoding providers, automated preference guesses, matching/scoring algorithm changes,
resume/profile claims, setup CTA (NS-450), or external actions.

## Open questions
Coordinating review approved shared array validation in packages/sources and apps/api so commas
remain literal. CLI parsing, DB schema and the matcher stay unchanged. The old API comma-refusal
test now verifies preservation and roundtrip. Occupational titles now live in data files
so the plain-words test needs no job-title exception. Browser regression lives in apps/worker,
using its existing Vite/Chromium tools and real session API with synthetic PGlite storage.
No new dependencies. Requirement vision wording now says professional rather than engineer.

## Expanded title and location search

Typing “engineering” offers Software Engineer, AI Engineer and Forward Deployed Engineer.
Search also accepts phrases like “forward deploy engineering”, common abbreviations and
specialties across the 23 major occupational groups. Use the [O*NET® extract](../../docs/occupation-data.md)
and the curated titles in `preference-highlights.json`.

Find Dallas and Austin with Texas or TX, the Bronx with New York or NY, and smaller towns
with their state. State searches put major cities first. Use population-ordered
[Census places](../../scripts/generate-preference-places.py) and [GeoNames](../../docs/geonames.md).
Existing saved choices, workplace preferences, scoring and manual entry stay unchanged.
Search the full catalogs in a local Web Worker. Keep the common choices and custom entry
usable if the catalogs fail to load. Test both the picks and the saved values in Chromium.

## Verification

Targeted: web 26 tests; sources 60 tests; API 18 tests; real-browser persistence regression passed.
Targeted Turbo typecheck: 15 successful tasks. Hook self-tests: all passed.
Full workspace lint/typecheck/test/build and eval replay run in PR CI before merge.
Independent coordinating and peer code/security review: no blockers; browser screenshots checked.
