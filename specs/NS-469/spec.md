# NS-469 — Show submission and stop times

DSH-001, DSH-006 · ADR-0058

## Why

Pickup marks the start of work. The applications list and detail view should show when work ended.

## Behavior and acceptance criteria

- [x] Show pickup while sending. Preserve queue estimates and undo timers.
- [x] Show the submission event time even after confirmation. Include applications entered as submitted.
- [x] Show the failure time for an open failure and the status transition time for a handoff or CAPTCHA skip.
- [x] Cover the database, API and shared local clock label with tests.

## Failure modes and observability

If the event is absent, only a current submitted status can use its own transition time.
Later statuses omit the clock when the submission time is unknown.
Keep the existing list and timeline spans. No new events or changes to ordering or sending.
