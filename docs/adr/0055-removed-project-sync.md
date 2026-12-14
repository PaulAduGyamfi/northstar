# ADR-0055: Preserve removed project intent across browser sync

Status: Accepted. Date: 2026-12-14. Requirements: GRW-001, GRW-005. Issue #1055.

A browser tab can send another snapshot after the user removes a Grow project. Deleting the
project alone cannot distinguish that snapshot from discovery of a new project.

Store a candidate-scoped removal marker using the existing normalized URL. Automatic sync and
refresh refuse a removed URL; only explicit Add from the signed-in user clears the marker.
Keep the marker outside the project row so removing a project continues removing its current
track and explicit Add gets a new track key. Historical check-ins retain their old key.

Serialize add, update, sync and remove with a candidate row lock. The transaction includes the
project, removal marker, linked track and check-in writes so sync cannot restore a track after
removal. The lock is per candidate because linked tracks are saved as a versioned whole list.

URLs remain private database data and never enter events or logs. This prevents future
recreations; removals made before this migration have no stored URL to recover.
