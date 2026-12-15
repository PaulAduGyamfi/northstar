"use client";

import { Clock3 } from "lucide-react";
import { useEffect, useState } from "react";
import type { ApplicationView } from "./pipeline";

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

export function PickupTime({ app }: { app: ApplicationView }) {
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
