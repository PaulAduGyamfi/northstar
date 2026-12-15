"use client";

import { Clock3 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { secondsLeft, undoTime } from "./approvals";
import { watchUndoClock } from "./auto-approved";

// Count down the saved deadline, even if this view opened halfway through.
// Expiry allows another read. Only that read can confirm what happened next.
export function UndoCountdown({ until, onEnd }: { until: string; onEnd?: () => void }) {
  const [now, setNow] = useState<number | null>(null);
  const notified = useRef<string | null>(null);
  const left = now === null ? null : secondsLeft(until, now);
  const ended = left === 0;
  const finish = useEffectEvent(() => onEnd?.());

  useEffect(() => {
    if (ended) {
      if (notified.current !== until) {
        notified.current = until;
        finish();
      }
      return;
    }
    setNow(Date.now());
    return watchUndoClock(true, setNow);
  }, [until, ended]);

  return (
    <span className="pickup-time" role="timer">
      <Clock3 size={15} aria-hidden="true" />
      {left === null ? (
        "Undo time left…"
      ) : ended ? (
        "Undo time ended."
      ) : (
        <span>
          <time dateTime={`PT${left}S`}>{undoTime(left)}</time> left to undo
        </span>
      )}
    </span>
  );
}
