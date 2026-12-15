"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { NOT_SAME_BUTTON, notSameWords } from "../../src/duplicates";

// "Not the same job" on one pair (NS-284): the API stores Paul's word, and the pair leaves the
// list for good. Nothing is merged, edited or deleted. The button stays down once it is saved;
// the next visit leaves the pair out.
export function NotSameButton({ suggestionId, label }: { suggestionId: string; label: string }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function decide(same: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(
        same ? "/api/jobs/duplicates/confirm" : "/api/jobs/duplicates/dismiss",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ suggestionId }),
        },
      );
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { result?: unknown } | null)?.result
        : (reply as { error?: unknown } | null)?.error;
      const saved =
        res.ok &&
        (same
          ? code === "confirmed" || code === "already"
          : code === "dismissed" || code === "already");
      setMessage(
        saved && same
          ? "Linked as the same role. Both records are kept; existing applications are unchanged."
          : notSameWords(code),
      );
      if (saved) setDone(true);
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : notSameWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button
        type="button"
        disabled={busy || done}
        aria-label={`Mark same role: ${label}`}
        onClick={() => void decide(true)}
      >
        Mark same role
      </button>
      <button
        type="button"
        disabled={busy || done}
        aria-label={`${NOT_SAME_BUTTON}: ${label}`}
        onClick={() => void decide(false)}
      >
        {NOT_SAME_BUTTON}
      </button>
      {message === null ? null : (
        <span role="status" className="muted">
          {" "}
          {message}
        </span>
      )}
    </span>
  );
}
