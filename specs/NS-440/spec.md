# NS-440 — Daylight for Northstar web

Requirements include UX-010, UX-013, UX-015, UX-019, UX-040 and UX-046.
See ADR-0058, DESIGN.md and .claude/rules/web.md.

## Why

A job seeker should recognize employers, see whether sending is on and find the next decision on a small screen. Secondary activity should stay available without crowding that first view.

## Behavior and acceptance criteria

- Activity shows three matches at most, with separate expandable groups for secondary tasks. Pending work and undo remain visible.
- Jobs is a main destination. An unseen match indicator clears after visiting the relevant list. Pending work and health indicators follow server state.
- A filled yellow star is the sole priority marker on a queue row. Removal still needs confirmation. Cancel leaves the row in place.
- Both themes keep employer logos legible and the chosen theme survives reload. Slow actions show the star over a skeleton. Reduced motion keeps feedback static.
- Check the web package with lint, typecheck, tests and production build. Exercise mobile and desktop layouts with synthetic data.

## Failure modes and observability

Retain readable company names and initials on lookup failure. Keep existing alerts when a source is unreadable. The session-protected APIs remain authoritative. The navigation endpoint returns flags and job IDs with private, no-store caching. No new telemetry or outbound job actions.

## Scope

This changes the web experience and shared design rules. Approval policy, ranking and worker behavior stay unchanged.
