# Connections on Jobs

Requirements OUT-003, UX-013, UX-018 and UX-019. Follow ADR-0082 and the web and tests rules.

## Why
Someone browsing jobs should see who they know at a company before opening the posting.

## Behavior and acceptance criteria
- Use the existing People you know import and the signed-in job match. Never fetch profile photos.
- Show overlapping initials and a short list of names with the remaining count. Open the matching people on the job page.
- Leave cards unchanged without a match. Keep the actions usable at phone size and in both themes.

## Failure modes and observability
A failed or stale lookup must not block browsing or show another job's people. Keep the current counts-only telemetry.

## Out of scope
No new storage, scraping, outreach or change to job ranking.
