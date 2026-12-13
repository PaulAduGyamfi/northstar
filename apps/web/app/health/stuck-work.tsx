"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  ACTION_LABELS,
  DEAD_LETTER_ACTIONS,
  type DeadLetterAction,
  type DeadLetterItem,
  letterFix,
  letterLine,
  letterTarget,
  nextStep,
  resolveMessage,
} from "../../src/dead-letters";
import { whenFull } from "../../src/feed-cards";
import { REACH_FAILED } from "../../src/plain-words";

// Stuck work (NS-215, RES-007): each open dead letter with Try again, Stop trying and I'll do it
// myself buttons (named so since NS-328). The API records the resolution as Paul's; the page says
// what happens next, then reloads the list.
export function StuckWork({ items }: { items: DeadLetterItem[] }) {
  const router = useRouter();
  // The browser's clock, set once it runs, so the server never words a time (web.md).
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function resolve(item: DeadLetterItem, action: DeadLetterAction) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch("/api/dead-letters/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deadLetterId: item.deadLetterId, action }),
      });
      if (!res.ok) {
        const reply: unknown = await res.json().catch(() => null);
        const code = (reply as { error?: unknown } | null)?.error;
        if (code === "already_resolved") {
          setMessage(resolveMessage(code));
          router.refresh();
        } else {
          setError(resolveMessage(code));
        }
        return;
      }
      setMessage(nextStep(item.kind, action));
      router.refresh();
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {message ? (
        <p className="muted" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="muted">Nothing is stuck.</p>
      ) : (
        <ul className="status-list">
          {items.map((item) => {
            const line = letterLine(item);
            const fix = letterFix(item.kind);
            const target = letterTarget(item);
            const fixHref = target?.href ?? fix?.href ?? null;
            const fixLabel = target ? "Open the application" : (fix?.label ?? null);
            return (
              <li key={item.deadLetterId}>
                <span className="status-label status-word">Stuck</span>
                <strong>{target ? `${line.what}: ${target.title}` : line.what}</strong>
                <span>{line.why}</span>
                {/* When, in words, worked out in the browser only (web.md). */}
                {now ? <span className="muted">{whenFull(item.deadAt, now)}</span> : null}
                <span>
                  {/* Its own step forward (NS-420), before the three choices. */}
                  {fixHref && fixLabel ? (
                    <>
                      <a className="link-arrow" href={fixHref}>
                        {fixLabel}
                      </a>{" "}
                    </>
                  ) : null}
                  {DEAD_LETTER_ACTIONS.map((action) => (
                    <button
                      key={action}
                      type="button"
                      className="secondary"
                      disabled={busy}
                      aria-label={`${ACTION_LABELS[action]}: ${line.what}`}
                      onClick={() => void resolve(item, action)}
                    >
                      {ACTION_LABELS[action]}
                    </button>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
