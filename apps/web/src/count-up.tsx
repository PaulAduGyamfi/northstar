"use client";

import { useEffect, useState } from "react";

// A number tile's figure counts up when the page opens (NS-340, issue 661). The server's page holds
// the real number, so it reads right before script runs and for a screen reader (the counting
// copy is hidden from it). Reduced motion shows the number at once.
const DURATION_MS = 500;

// The figure shown `elapsed` ms into the count: an ease-out from 0 to `value`, whole numbers only.
export function countAt(value: number, elapsed: number): number {
  if (elapsed >= DURATION_MS || value <= 0) return value;
  const t = Math.max(0, elapsed) / DURATION_MS;
  return Math.round(value * (1 - (1 - t) ** 3));
}

export function CountUp({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (value <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const next = countAt(value, now - start);
      setShown(next);
      if (next !== value) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <span className={className}>
      <span aria-hidden="true">{shown}</span>
      <span className="visually-hidden">{value}</span>
    </span>
  );
}
