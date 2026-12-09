"use client";

import { useEffect, useState } from "react";
import { type ProgressView, timeLeftWords } from "../src/progress";

// Ticks the time-left words twice a minute: often enough that "About 3 minutes left" never sits
// stale for long, rarely enough to cost nothing.
const TICK_MS = 30_000;

// "About 3 minutes left" beside a working step (NS-337 slice 2). Worked out in the browser only
// (`now` starts null), so the server's render and the first paint never disagree; until then, and
// whenever there's nothing to say, it shows nothing.
export function TimeLeft({ progress }: { progress: ProgressView | null | undefined }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const words = now === null ? null : timeLeftWords(progress, now);
  if (words === null) return null;
  return <span className="progress-eta">{words}</span>;
}
