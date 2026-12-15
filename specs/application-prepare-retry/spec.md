# Retry a stopped application

“Try again now” on a queued application must keep its connection open until
Temporal confirms or rejects the start. Use the same candidate, application,
round and retry key as before. Keep worker readiness and approval checks intact.
Never send an application from the retry endpoint (APPLY-004, DSH-006).

Show the difference between a confirmed start, preparation being off, a stopped
worker and an unknown result. A missing form is a job-site problem. Offer a
safe link to check the posting when available and explain how to avoid a second
submission if applying by hand. Keep all handoff and manual submission guards.

Show the Northstar mark and “Starting…” immediately on the active retry button.
Keep it visible with “Checking…” while waiting for a new status. Respect reduced
motion and restore the action on failure or when the wait ends.
Use the shared sky, blue and indigo backgrounds for application help and retry
panels in both themes. Reserve amber for the status mark and warning edge.

Test resource cleanup in both outcomes, stale and disabled states, the missing
form page, normal missing answers and safe links with synthetic data.
