"use client";
import { useEffect, useState } from "react";
import { watchMotion } from "./motion-visibility";

export function LoadingWire() {
  return (
    <div ref={watchMotion} className="loading-wire" aria-hidden="true">
      <span className="skeleton skeleton-line" data-size="title" />
      <span className="skeleton skeleton-line" />
      <span className="skeleton skeleton-line" data-size="short" />
      <span className="skeleton skeleton-block" />
      <span className="brand-mark" />
    </div>
  );
}

// Short operations complete without a flash. A slow action never covers an undo button.
export function ActionProgress() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let count = 0;
    const start = () => {
      count++;
      setBusy(true);
    };
    const stop = () => {
      count = Math.max(0, count - 1);
      if (!count) setBusy(false);
    };
    window.addEventListener("ns:waiting", start);
    window.addEventListener("ns:done", stop);
    return () => {
      window.removeEventListener("ns:waiting", start);
      window.removeEventListener("ns:done", stop);
    };
  }, []);
  return busy ? (
    <div role="status" className="action-progress">
      <LoadingWire />
      <span className="visually-hidden">Working…</span>
    </div>
  ) : null;
}
