# ADR-0058 — Daylight web interface

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed for NS-440. Supersedes the visual decisions of ADR-0045.

## Context

The product owner requested a simpler home page, recognizable company marks, an illustrated star identity, a dark mode switch, compact type and visible feedback for slow operations.

## Decision

Use the Daylight system documented in DESIGN.md. Serve local Plus Jakarta Sans for headings under the included OFL and Inter for body text. Reuse Tailwind and Lucide. Keep the preference in a first-party theme cookie. Local publisher icons from the Google favicon service are named for their domains. Other employers use the existing authenticated logo proxy.

Keep navigation order consistent across desktop and phone. Derive attention flags from existing API reads and track viewed job IDs in tab storage. Preserve the application's confirmation and undo behavior.

## Consequences

The root layout reads a cookie, so sign-in renders dynamically. The navigation route adds background reads while the app is visible. Maintain local logo files when publishers change their marks. Reverting this change requires no database migration.
