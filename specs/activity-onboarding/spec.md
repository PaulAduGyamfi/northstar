# Guided setup on Activity and shared application answers

Requirements include UX-001, APPLY-001, APPLY-004, ANS-001, ANS-003–006 and CPG-003.
See ADR-0058, ADR-0064 and ADR-0075, plus the web, database, worker and model rules.

## Why

A new user should be able to start with a resume, check a few facts and let the app prepare jobs. Returning users should see outstanding questions and have a way to supply an answer once for matching jobs.

## Behavior and checks

- Activity keeps the standard shell. Skip, finish later, resume and manual reentry work on phone and desktop. Read failures never auto-fill blank defaults. The Chromium test in setup-browser covers the steps, saved details and navigation.
- Contact suggestions come from the current imported document. The user checks and saves them. Existing confirmed details win. Tests cover ambiguous input and stale sources.
- Save authorization and the two sponsorship periods together for one country. Unknown countries and conflicts stay unresolved. A previously stored general answer never supplies a new country-specific commitment.
- In Needs you, explicitly choose a reusable answer when the exact question, choices, limits and scope support it. Otherwise confirm only one job. Revalidate the group before writing. A stale group has no effect.
- After a durable save, request preparation for matching eligible jobs. Tests exercise multiple jobs, partial progress, changed forms, handoffs, a delayed starter and existing answers. No approval or undo window changes.
- A person can select a resume line or saved story, provide fragments, review a supported draft and optionally keep facts for future drafts. A confirmed answer for one job stays separate from saved experience.
- My profile links to the existing editors and back to guided setup. No new top-level navigation item.

## Failure modes and visibility

A failed save keeps the input visible. Read errors have a retry path. A worker outage leaves the durable event for normal pickup. Report requested starts and remaining questions separately. Existing session, ledger, model budgets and evidence checks remain in force. Never include personal details in progress counts or logs.

## Limits

Site handoffs, ambiguous submissions, required disclosures, unsupported controls and job-specific decisions retain their existing safeguards. No automatic external action is authorized by opening the guide or saving a story.
