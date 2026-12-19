"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { QUEUE_BUTTON, queueResultWords } from "../../src/jobs";

// "Prepare an application" on one job (NS-293). The API turns the job into an application that
// Northstar prepares next; nothing is sent until Paul approves it in the Queue. The answer shows
// here in plain words; a refusal that changed the row reloads the page.
export function QueueButton({ jobId, label }: { jobId: string; label: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once added, the button stays down and its words stay up: reloading at once would swap the row
  // for its My applications link before Paul reads that nothing is sent until he approves. The next visit
  // shows the link.
  const [added, setAdded] = useState(false);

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
      if (res.ok && (code === "added" || code === "already_added")) setAdded(true);
      else if (code === "linked_application" || code === "already_applied" || code === "not_found")
        router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : queueResultWords(null));
    } finally {
      setBusy(false);
    }
  }

  const buttonText = busy ? "Adding…" : added ? "Added" : QUEUE_BUTTON;
  return (
    <span className="job-prepare">
      <button
        type="button"
        className="primary"
        aria-busy={busy}
        disabled={busy || added}
        aria-label={`${buttonText}: ${label}`}
        onClick={queue}
      >
        {buttonText}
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
