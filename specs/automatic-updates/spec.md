# Deliver Northstar updates from GitHub on normal startup

RES-011 · NS-295 launcher

## Request

Deliver ongoing changes through the official protected main branch. Pick them up
on this computer without requiring a download, a Git command for each update or
a background restart in the middle of an application.

## Plan and checks

1. Keep the existing build, settings, database migration, readiness and service
   sequence. Before that sequence, serialize launches and check for a running app.
2. Only a clean local main checkout from the official project can advance.
   Confirm GitHub's protected branch and required checks, fetch the pinned commit,
   recheck eligibility and fast-forward only. Keep local work, ignored files and
   user settings. Stay on the local version when offline or in a development copy.
3. Install with the frozen lockfile. Retry an interrupted install on the next
   start, before loading any service. Do not stash, reset, restart an active worker
   or change database volumes.
4. Use isolated Git repositories and simulated remote responses to check success,
   skips and recovery. Document the initial handoff and local-only start.
