"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { secondsLeft, undoErrorWords, undoLabel } from "../src/approvals";
import {
  AUTO_TITLE,
  AUTO_UNDONE,
  AutoApprovedBody,
  type AutoApprovedItem,
  autoLine,
  watchUndoClock,
} from "../src/auto-approved";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import { JobGrade } from "../src/job-grade";
import { REACH_FAILED } from "../src/plain-words";

// How often Activity asks again what is going out by itself.
const POLL_MS = 10_000;

// Applications a rule approved, each with its two-minute Undo (NS-416, ADR-0050): read in the
// browser from GET /approvals/auto-approved, never while the tab is hidden, and drawn only while
// something can still be stopped. Undo is the Queue's own POST /approvals/undo; the countdown reads
// the API's `effectiveAt` (the database clock), as the Queue's does.
export function AutoApproved() {
  const [items, setItems] = useState<AutoApprovedItem[]>([]);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let out = false;
    const read = async () => {
      if (out || document.visibilityState === "hidden") return;
      out = true;
      try {
        const res = await apiFetch("/api/approvals/auto-approved");
        const parsed = res.ok ? AutoApprovedBody.safeParse(await res.json()) : null;
        // A failed read keeps what was shown: its own countdown still ends it.
        if (live && parsed?.success) {
          const next = parsed.data.items;
          if (next.length) setNow(Date.now());
          setItems((was) => (!next.length && !was.length ? was : next));
        }
      } catch {
        // Nothing to say here: the next read tries again.
      } finally {
        out = false;
      }
    };
    void read();
    const poll = setInterval(() => void read(), POLL_MS);
    return () => {
      live = false;
      clearInterval(poll);
    };
  }, []);

  async function undo(item: AutoApprovedItem) {
    setBusy(item.decisionId);
    setMessage(null);
    try {
      const res = await apiFetch("/api/approvals/undo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decisionId: item.decisionId }),
      });
      const answer: unknown = await res.json().catch(() => null);
      const code =
        answer !== null && typeof answer === "object" && "error" in answer
          ? answer.error
          : undefined;
      if (res.ok) {
        setItems((was) => was.filter((i) => i.decisionId !== item.decisionId));
        setMessage(AUTO_UNDONE);
      } else {
        setMessage(undoErrorWords(res.status, code));
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(null);
    }
  }

  const open = items.filter((i) => secondsLeft(i.effectiveAt, now) > 0);
  const counting = open.length > 0;
  useEffect(() => watchUndoClock(counting, setNow), [counting]);
  if (open.length === 0 && message === null) return null;
  return (
    <section className="card mt-8" aria-labelledby="going-out">
      <h2 id="going-out">{AUTO_TITLE}</h2>
      {open.map((item) => (
        <div key={item.decisionId} className="preview-actions">
          <p>{autoLine(item)}</p>
          <JobGrade score={item.fit?.score} band={item.fit?.band} />
          <button
            type="button"
            className="secondary"
            disabled={busy !== null}
            onClick={() => void undo(item)}
          >
            {undoLabel(secondsLeft(item.effectiveAt, now))}
          </button>
        </div>
      ))}
      <p role="status" aria-live="polite">
        {message}
        {message === AUTO_UNDONE ? (
          <>
            {" "}
            <Link href="/approvals">Open To approve</Link>
          </>
        ) : null}
      </p>
    </section>
  );
}
