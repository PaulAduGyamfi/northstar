"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  BackfillView,
  CHECK_LABEL,
  isMoving,
  NOT_NOW_LABEL,
  phaseLines,
  readyLine,
  refusedWords,
  START_LABEL,
} from "../../../src/backfill";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";

// How often the page asks again while Northstar is counting or sorting.
const POLL_MS = 3000;

// The buttons for one backfill: Check, then Start or Not now on the estimate. Every press goes
// to the API's session routes; the page only shows what the API answers.
export function BackfillForm({ initial }: { initial: BackfillView }) {
  const [view, setView] = useState<BackfillView>(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // While counting or sorting, ask again every few seconds, never while the tab is hidden or a
  // read is still out.
  useEffect(() => {
    if (!isMoving(view)) return;
    let reading = false;
    const timer = setInterval(async () => {
      if (reading || document.visibilityState !== "visible") return;
      reading = true;
      try {
        const res = await apiFetch("/api/pipeline/backfill", { method: "GET" });
        const next = BackfillView.safeParse(await res.json().catch(() => null));
        if (res.ok && next.success) setView(next.data);
      } catch {
        // The next tick asks again.
      } finally {
        reading = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [view]);

  async function press(path: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const json: unknown = await res.json().catch(() => null);
      const next = res.ok ? BackfillView.safeParse(json) : null;
      if (next?.success) setView(next.data);
      else {
        const error = (json as { error?: unknown } | null)?.error;
        setMessage(refusedWords(res.status, typeof error === "string" ? error : undefined));
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  const needs = readyLine(view.ready);
  const canCheck = needs === null && !isMoving(view) && view.phase !== "waiting";
  return (
    <div>
      {needs === null ? null : (
        <p>
          {needs.text} {needs.link ? <Link href={needs.link}>Open Gmail and Calendar</Link> : null}
        </p>
      )}
      {/* One message area that stays mounted, so a screen reader hears each change. */}
      <div role="status" aria-live="polite">
        {phaseLines(view).map((line) => (
          <p key={line}>{line}</p>
        ))}
        {message === null ? null : <p>{message}</p>}
      </div>
      {view.phase === "waiting" ? (
        <p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void press("/api/pipeline/backfill/start")}
          >
            {START_LABEL}
          </button>{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => void press("/api/pipeline/backfill/cancel")}
          >
            {NOT_NOW_LABEL}
          </button>
        </p>
      ) : null}
      {canCheck ? (
        <p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void press("/api/pipeline/backfill/check")}
          >
            {CHECK_LABEL}
          </button>
        </p>
      ) : null}
    </div>
  );
}
