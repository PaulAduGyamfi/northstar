"use client";

import { useEffect, useState } from "react";

// A toast (NS-340, issue 661): one short line after a save that floats in and leaves by itself
// after a few seconds. Its status region is always on the page and only its words change, so a
// screen reader reliably hears each new message once. A new message shows again even when its
// words repeat (a new `id`).
export const TOAST_MS = 4000;

export function Toast({ message, id }: { message: string | null; id: number }) {
  const [visible, setVisible] = useState(message !== null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new id shows the toast again.
  useEffect(() => {
    if (message === null) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), TOAST_MS);
    return () => clearTimeout(timer);
  }, [message, id]);
  return (
    <p className="toast" role="status">
      {visible && message !== null ? message : ""}
    </p>
  );
}
