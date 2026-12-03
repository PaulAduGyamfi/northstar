"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Keeps an application's own page current while Northstar works on it (NS-337): it asks the
// server for the page again every 5 seconds, as "Working on now" does, and never while the tab is
// hidden. It is only rendered for a working step, so a still page asks nothing; once the step
// changes to one that isn't working, the refreshed page no longer renders it and the asking stops.
export const REFRESH_MS = 5_000;

export function RefreshWhileWorking() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
