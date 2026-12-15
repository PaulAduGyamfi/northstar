import { applicationLane } from "./activity";
import type { QueueItem } from "./approvals";
import type { HandoffItem } from "./handoffs";
import type { ApplicationView } from "./pipeline";
import type { ApiResult, DotStatus, HealthView } from "./system";

// These three independent reads also power Activity and the dock. A handoff owns its
// application step. Pending approvals are counted by request, never by application status.
export function reviewWork(
  queue: ApiResult<{ items: QueueItem[] }>,
  hands: ApiResult<{ items: HandoffItem[] }>,
  apps: ApiResult<{ items: ApplicationView[] }>,
) {
  const requests = queue.kind === "ok" ? queue.body.items : [];
  const handoffs = hands.kind === "ok" ? hands.body.items : [];
  const onSite = new Set(handoffs.map((item) => item.applicationId));
  const blocked =
    apps.kind === "ok"
      ? apps.body.items.filter(
          (app) =>
            !onSite.has(app.applicationId) &&
            applicationLane(app) === "attention" &&
            (app.status !== "awaiting_approval" || app.blocker?.stage === "approved_waiting"),
        )
      : [];
  const count =
    queue.kind === "ok" && hands.kind === "ok" && apps.kind === "ok"
      ? requests.length + handoffs.length + blocked.length
      : null;
  return { requests, handoffs, blocked, count };
}

export function headerStatus(
  health: ApiResult<HealthView>,
  scanning: boolean,
): DotStatus | "unavailable" | "scanning" | "paused" {
  if (health.kind !== "ok") return "unavailable";
  if (health.body.overall === "down") return "down";
  if (
    health.body.subsystems.some(
      (p) => p.kind === "switch" && p.subsystem === "auto_apply" && p.health !== "healthy",
    )
  )
    return "paused";
  if (health.body.overall === "degraded") return "degraded";
  return scanning ? "scanning" : "healthy";
}
