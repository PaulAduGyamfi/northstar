"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";

export function PrepareNow({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/applications/prepare-now", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId }),
      });
      const body = (await res.json().catch(() => ({}))) as { startedNow?: unknown };
      setMessage(
        res.ok && body.startedNow === true
          ? "Northstar is preparing this application now. It will ask for your OK before sending."
          : "It has not started yet. Check that Northstar is running, then try again.",
      );
      if (res.ok && body.startedNow === true) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : "Northstar did not answer. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Ready to try again?</h2>
      <p className="muted">
        After you save missing profile details, start another preparation pass here. Short answers
        approved in To approve become usable after the two-minute undo window.
      </p>
      <button type="button" className="primary" disabled={busy} onClick={() => void start()}>
        {busy ? "Starting…" : "Try again now"}
      </button>
      <p role="status">{message}</p>
    </section>
  );
}
