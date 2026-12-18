# Show when a live application review began

DSH-001, DSH-006, UX-020 · ADR-0058

## Behavior

Show **Pending since** beside **Waiting for your OK**, with the current request's
filing time in the reader's local time zone. An earlier failed attempt does not
date the new request. Retain failure history in the details. Use the same clock
on the application list, job, and progress views. Avoid a second update time on
the same row.

## Checks

- Verify the request time on the application list and timeline, including when
  the request was filed after the application last changed status.
- A turned-down package without a live request gets no pending clock. A real
  stop, submission, undo countdown or approved pickup retains its own timing.

## Compatibility

Use the existing approval read. Older responses with a live manual approval
but no request time can use the status transition time. No migration, new
events, changes to decisions or changes to queue order.
