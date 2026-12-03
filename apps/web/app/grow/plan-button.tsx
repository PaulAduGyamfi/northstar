"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { planWords } from "../../src/grow-tracks";
import { REACH_FAILED } from "../../src/plain-words";

// "Plan my week" (NS-324 slice 1, GRW-003/004): what `profile growth plan` does. A week is
// planned once; a second press says it already is.
export function PlanButton() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function plan() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/growth/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessage(planWords(res.status, body));
      if (res.ok) router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="secondary" disabled={busy} onClick={() => void plan()}>
        Plan my week
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </>
  );
}
