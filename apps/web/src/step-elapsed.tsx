"use client";

import { Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { observeMotion } from "./motion-visibility";
import { elapsedTime } from "./progress";

// Share a single second tick across visible applications. The source of truth is
// the recorded start, so scrolling back or waking the tab never loses time.
const visible = new Set<(now: number) => void>();
let clock: ReturnType<typeof setInterval> | undefined;

function tick() {
  const now = Date.now();
  for (const update of visible) update(now);
}

function watch(element: HTMLElement, update: (now: number) => void) {
  const remove = () => {
    visible.delete(update);
    if (!visible.size) {
      clearInterval(clock);
      clock = undefined;
    }
  };
  const disconnect = observeMotion(element, (shown) => {
    if (!shown) return remove();
    visible.add(update);
    update(Date.now());
    clock ??= setInterval(tick, 1000);
  });
  return () => {
    disconnect();
    remove();
  };
}

export function StepElapsed({ start }: { start: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (ref.current) return watch(ref.current, setNow);
  }, []);
  const elapsed = now === null ? null : elapsedTime(start, now);
  return (
    <span
      ref={ref}
      className="step-elapsed"
      role="timer"
      aria-label="Time in this step"
      aria-live="off"
    >
      <Timer size={15} aria-hidden="true" />
      <time dateTime={elapsed ? `PT${elapsed.seconds}S` : undefined}>
        {elapsed?.label ?? "––:––"}
      </time>{" "}
      elapsed
    </span>
  );
}
