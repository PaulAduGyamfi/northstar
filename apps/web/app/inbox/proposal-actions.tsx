"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  type ProposalChoice,
  type ProposalView,
  proposalDecided,
  proposalProblem,
} from "../../src/inbox";
import { REACH_FAILED } from "../../src/plain-words";

// Yes and No for one email that may change an application's status (NS-321 slice 2). Yes moves
// it, as Paul, only from the status the page shows; No leaves it. The row stays until the next
// visit, so the words after the choice stay in view; a decided row has no buttons left.
export function ProposalActions({
  gmailMessageId,
  status,
  label,
}: {
  gmailMessageId: string;
  // The status the page shows next to the email.
  status: ProposalView["status"];
  // What the email is about, for the buttons' accessible names.
  label: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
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
        body: JSON.stringify(
          choice === "confirm"
            ? { gmailMessageId, decision: choice, status }
            : { gmailMessageId, decision: choice },
        ),
      });
      const reply: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const code = (reply as { error?: unknown } | null)?.error;
        setError(proposalProblem(code));
        // Nothing left to decide here: only a failed save can be tried again.
        if (code !== "unavailable") setDone(true);
        return;
      }
      setMessage(proposalDecided(choice));
      setDone(true);
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      {done ? null : (
        <>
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
        </>
      )}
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
