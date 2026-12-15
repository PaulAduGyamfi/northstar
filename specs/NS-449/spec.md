# NS-449: Illustrated page fallbacks

Requirements for UX-013, UX-015, UX-018 and UX-019 under ADR-0058 and the web and test rules.

## Why
Make it easy to recognize a missing page and find the way back to Activity.

## Behavior and acceptance criteria
- A missing page shows a decorative 404, a plain heading and a link to Activity.
- A render failure offers another attempt and a link to Activity. It never prints the error.
- Both pages use the shared navigation and fit phone and desktop screens in both themes.
- The sky fills the viewport below the header, with no inset panel or rounded corners.

## Failure modes
If the local star mascot fails to load, the words and actions still work.

## Observability and scope
Keep existing Next.js error handling. No new telemetry, routes or changes to data requests.
