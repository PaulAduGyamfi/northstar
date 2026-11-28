"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { QUEUE_BUTTON, queueResultWords } from "../../src/jobs";

// "Prepare an application" on one job (NS-293). The API turns the job into an application that
// Northstar prepares next; nothing is sent until Paul approves it in the Queue. The answer shows
// here in plain words, then the page reloads so the job shows where its application is.
export function QueueButton({ jobId, label }: { jobId: string; label: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function queue() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/jobs/queue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { result?: unknown } | null)?.result
        : (reply as { error?: unknown } | null)?.error;
      setMessage(queueResultWords(code));
      if (res.ok || code === "already_applied" || code === "not_found") router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : queueResultWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button
        type="button"
        disabled={busy}
        aria-label={`${QUEUE_BUTTON}: ${label}`}
        onClick={queue}
      >
        {QUEUE_BUTTON}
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
