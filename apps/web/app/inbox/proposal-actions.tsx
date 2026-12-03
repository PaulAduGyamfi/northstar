"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { type ProposalChoice, proposalDecided, proposalProblem } from "../../src/inbox";
import { REACH_FAILED } from "../../src/plain-words";

// Yes and No for one email that may change an application's status (NS-321 slice 2). Yes moves
// it, as Paul; No leaves it. The words after the choice show here, then the page reloads.
export function ProposalActions({
  gmailMessageId,
  label,
}: {
  gmailMessageId: string;
  // What the email is about, for the buttons' accessible names.
  label: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function decide(choice: ProposalChoice) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch("/api/inbox/status-proposals/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ gmailMessageId, decision: choice }),
      });
      const reply: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const code = (reply as { error?: unknown } | null)?.error;
        setError(proposalProblem(code));
        if (code !== "unavailable") router.refresh();
        return;
      }
      setMessage(proposalDecided(choice));
      router.refresh();
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        aria-label={`Yes, move it: ${label}`}
        onClick={() => void decide("confirm")}
      >
        Yes, move it
      </button>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        aria-label={`No, leave it: ${label}`}
        onClick={() => void decide("dismiss")}
      >
        No, leave it
      </button>
      {message ? (
        <span className="muted" role="status">
          {" "}
          {message}
        </span>
      ) : null}
      {error ? (
        <span className="error" role="alert">
          {" "}
          {error}
        </span>
      ) : null}
    </span>
  );
}
