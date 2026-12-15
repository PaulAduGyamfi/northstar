# Navigation for the daily job search

Approved design audit · UX-013, UX-019, UX-020, UX-040, APR-001 · ADR-0018, ADR-0058 and web rules

## Why
Activity counts must lead to the work they describe. A person who needs to finish a job form could open an empty approval queue. Interviews and service status could disappear behind an offscreen menu.

## Behavior and acceptance
- Keep the desktop header and mobile dock in Activity, Jobs, Applications, Review, Inbox order. Keep direct Status and Account links. Check 320px phones through wide screens and landscape.
- Use one review calculation for the badge, Activity and Review. Include decisions, outstanding site steps and application input. A linked handoff and its application appear once. Keep urgent requests, notification selection, undo and batch restrictions intact.
- Match Activity shortcuts to application filters. Preserve links, shell authentication, and existing settings including passkeys, notifications and sign-out.
- Group Account by task. Link Interviews from Inbox and Activity, Growth plan from Career DNA and Career DNA from Account and Activity.

## Failure modes and observability
An unreadable list makes the total unknown. Surface available tasks and retry for failed reads. The navigation endpoint returns counts, flags and matched job IDs only. No new writes, permissions, analytics or background actions.

## Out of scope
Changing approval policy, external actions, storage and application state transitions.
