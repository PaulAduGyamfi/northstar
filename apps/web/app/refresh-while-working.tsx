"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

// Keeps an application's own page current while Northstar works on it (NS-337): it asks the
// server for the page again every 5 seconds, as "Working on now" does, and never while the tab is
// hidden. It is only rendered for a working step, so a still page asks nothing; once the step
// changes to one that isn't working, the refreshed page no longer renders it and the asking stops.
export const REFRESH_MS = 5_000;
// A step that never ends (the worker stopped) would otherwise ask forever: after half an hour the
// page stops asking, and a reload starts it again.
export const MAX_REFRESHES = 360;

// One tick's choice: stop for good, skip this tick, or ask. Never while hidden, and never while the
// last refresh is still out, so a slow API can't pile requests up.
export function refreshTick(
  asked: number,
  hidden: boolean,
  busy: boolean,
): "stop" | "skip" | "ask" {
  if (asked >= MAX_REFRESHES) return "stop";
  return hidden || busy ? "skip" : "ask";
}

export function RefreshWhileWorking({ intervalMs = REFRESH_MS }: { intervalMs?: number } = {}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Read inside the timer, so a tick sees the latest pending flag without restarting the timer.
  const busy = useRef(false);
  busy.current = pending;

  useEffect(() => {
    let asked = 0;
    const timer = setInterval(() => {
      const choice = refreshTick(asked, document.hidden, busy.current);
      if (choice === "stop") clearInterval(timer);
      if (choice !== "ask") return;
      asked += 1;
      startTransition(() => router.refresh());
    }, intervalMs);
    return () => clearInterval(timer);
  }, [router, intervalMs]);
  return null;
}
