"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { PREPARE_AGAIN_BUTTON, PREPARE_AGAIN_HINT, prepareAgainWords } from "../../../src/pipeline";

// "Prepare it again" on a turned-down application (NS-293). The API sends it back to be
// prepared as a new version for Paul's approval; the answer shows here (a refusal that changed
// the page reloads it).
export function PrepareAgain({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once sent back, the button stays down and its words stay up: reloading at once would drop
  // this card (the timeline no longer offers it) before Paul reads what happens next.
  const [done, setDone] = useState(false);

  async function prepareAgain() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/applications/requeue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId }),
      });
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { result?: unknown } | null)?.result
        : (reply as { error?: unknown } | null)?.error;
      setMessage(prepareAgainWords(code));
      if (res.ok) setDone(true);
      else if (code === "not_turned_down" || code === "not_found") router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : prepareAgainWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p>{PREPARE_AGAIN_HINT}</p>
      <button type="button" disabled={busy || done} onClick={prepareAgain}>
        {PREPARE_AGAIN_BUTTON}
      </button>
      {message === null ? null : (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </div>
  );
}
