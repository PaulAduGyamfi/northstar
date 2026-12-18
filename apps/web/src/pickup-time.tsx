"use client";

import { Clock3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { undoDeadline } from "./auto-submit-blockers";
import { type ApplicationView, approvalPendingSince, preparationStart } from "./pipeline";
import { StepElapsed } from "./step-elapsed";
import { UndoCountdown } from "./undo-countdown";

// The browser knows the reader's time zone. Never roll an elapsed check forward by
// guessing the worker cadence; the worker may have stopped or picked this up already.
export function pickupClock(at: string, now: number): string | null {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= now) return null;
  return localClock(date, now);
}

function localClock(date: Date, now: number) {
  const today = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(undefined, {
    ...(today ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    ...(date.getTime() - now < 60_000 ? { second: "2-digit" } : {}),
  });
}

function outcome(app: ApplicationView) {
  if (app.submittedAt || app.status === "submitted")
    return { label: "Submitted at", at: app.submittedAt ?? app.updatedAt };
  const pending = approvalPendingSince(app);
  if (pending) return { label: "Pending since", at: pending };
  if (app.openFailure) return { label: "Stopped at", at: app.openFailure.deadAt };
  if (app.status === "needs_human" || app.skipReason === "captcha")
    return { label: "Stopped at", at: app.updatedAt };
  return null;
}

// A queue check can recur or be skipped. Only the recorded claim is a pickup.
export function pickupLabel(app: ApplicationView, now: number) {
  const result = outcome(app);
  if (result) return { ...result, clock: localClock(new Date(result.at), now) };
  if (app.status === "submitting" && app.pickedUpAt) {
    return {
      label: "Picked up at",
      at: app.pickedUpAt,
      clock: localClock(new Date(app.pickedUpAt), now),
    };
  }
  if (app.pickup) {
    const clock = pickupClock(app.pickup.at, now);
    if (clock)
      return {
        label: app.pickup.kind === "scheduled" ? "Next check at" : "Next check around",
        at: app.pickup.at,
        clock,
      };
  }
  if (app.blocker?.reasons.includes("approved_queued") && app.readySince) {
    return {
      label: "Ready since",
      at: app.readySince,
      clock: localClock(new Date(app.readySince), now),
    };
  }
  return null;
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
  const at = outcome(app)?.at ?? app.pickup?.at ?? app.pickedUpAt ?? app.readySince;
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
  const start = preparationStart(app);
  if (start !== null) return <StepElapsed start={start} />;
  const timing = now === null ? null : pickupLabel(app, now);
  if (!timing) {
    if (now === null && at) return null;
    if (!app.pickup && !app.blocker?.reasons.includes("approved_queued")) return null;
    return <span className="pickup-unknown">Next check unavailable</span>;
  }
  return (
    <span className="pickup-time">
      <Clock3 size={15} aria-hidden="true" />
      <span>
        {timing.label} <time dateTime={timing.at}>{timing.clock}</time>
      </span>
    </span>
  );
}
