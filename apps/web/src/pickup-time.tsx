"use client";

import { Clock3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { undoDeadline } from "./auto-submit-blockers";
import type { ApplicationView } from "./pipeline";
import { UndoCountdown } from "./undo-countdown";

// The browser knows the reader's time zone. Never roll an elapsed check forward by
// guessing the worker cadence; the worker may have stopped or picked this up already.
export function pickupClock(at: string, now: number): string | null {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= now) return null;
  const today = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(undefined, {
    ...(today ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    ...(date.getTime() - now < 60_000 ? { second: "2-digit" } : {}),
  });
}

// Detail pages need a single fresh read after undo. The activity and applications
// lists already poll, and the drawer owns its own snapshot.
function DetailCountdown({ until }: { until: string }) {
  const router = useRouter();
  return <UndoCountdown until={until} onEnd={() => router.refresh()} />;
}

export function PickupTime({
  app,
  refreshAfterUndo = false,
}: {
  app: ApplicationView;
  refreshAfterUndo?: boolean;
}) {
  const pickup = app.pickup;
  const at = pickup?.at;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!at) return;
    const start = Date.now();
    setNow(start);
    const delay = Date.parse(at) - start;
    if (delay <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), delay + 10);
    return () => window.clearTimeout(timer);
  }, [at]);
  const until = app.status === "awaiting_approval" ? undoDeadline(app.blocker) : null;
  if (until)
    return refreshAfterUndo ? <DetailCountdown until={until} /> : <UndoCountdown until={until} />;
  if (!pickup) {
    if (!app.blocker?.reasons.includes("approved_queued")) return null;
    return <span className="pickup-unknown">Pickup time pending</span>;
  }
  if (now === null) return null;
  const clock = pickupClock(pickup.at, now);
  return clock ? (
    <span className="pickup-time">
      <Clock3 size={15} aria-hidden="true" />
      <span>
        {pickup.kind === "estimated" ? "Next check around" : "Next check at"}{" "}
        <time dateTime={pickup.at}>{clock}</time>
      </span>
    </span>
  ) : (
    <span className="pickup-unknown">Waiting for a pickup update</span>
  );
}
