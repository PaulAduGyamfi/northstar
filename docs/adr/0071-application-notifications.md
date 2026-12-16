# Application notifications

Accepted (agent, under ADR-0016). NS-427, #1013.

The scheduled worker batches application approvals at most hourly. A single request keeps
its existing action. Several requests open the approval list. Sent and checked events share
a daily summary after 19:00 in the alert zone, with UTC as the fallback. The summary counts
unclaimed events within the existing 24-hour freshness window. An unchecked receipt belongs
in the attention list.

Serialize claims per candidate, commit before network delivery and keep the existing
per-item keys. This makes replay and the transition from immediate delivery safe. If the
worker dies after a claim, the stale-claim path reports uncertainty. Do not retry a push
whose outcome is unknown. A worker offline longer than the window may omit stale news.
