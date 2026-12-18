"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { pollWhileVisible, REFRESH_MS } from "../src/visible-refresh";

// The page removes this component when work ends. A long-running application
// needs the same updates as a new one, even after hours on the same page.
export function RefreshWhileWorking({ intervalMs = REFRESH_MS }: { intervalMs?: number } = {}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Read the latest transition state without restarting the clock on each render.
  const busy = useRef(false);
  busy.current = pending;

  useEffect(() => {
    return pollWhileVisible(() => {
      if (!busy.current) startTransition(() => router.refresh());
    }, intervalMs);
  }, [router, intervalMs]);
  return null;
}
