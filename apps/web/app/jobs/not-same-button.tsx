"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { NOT_SAME_BUTTON, notSameWords } from "../../src/duplicates";

// Resolve exactly the displayed suggestion. Re-read both Jobs lists in place so
// they cannot keep offering a stale decision after a link or dismissal.
export function NotSameButton({ suggestionId, label }: { suggestionId: string; label: string }) {
  const router = useRouter();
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
          ? "Linked. Northstar will skip this copy and keep both records."
          : notSameWords(code),
      );
      if (saved) setDone(true);
      if (saved || code === "already_resolved") router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : notSameWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="job-list-footer">
      <button
        type="button"
        disabled={busy || done}
        aria-label={`Link and skip: ${label}`}
        onClick={() => void decide(true)}
      >
        Link and skip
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
