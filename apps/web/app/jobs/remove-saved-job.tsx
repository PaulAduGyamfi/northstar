"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";

export function RemoveSavedJob({
  jobId,
  label,
  draft,
}: {
  jobId: string;
  label: string;
  draft: boolean;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/jobs/remove-saved", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
      if (response.ok && (await response.json()).removed === true) {
        setConfirm(false);
        setBusy(false);
        router.refresh();
        return;
      }
      setError(
        response.status === 401
          ? "Sign in again to remove this job."
          : "Couldn’t remove this job. Try again.",
      );
    } catch (e) {
      setError(isTimeout(e) ? TIMED_OUT_MESSAGE : "Couldn’t reach Northstar. Try again.");
    }
    setBusy(false);
  }
  if (!confirm)
    return (
      <button
        type="button"
        className="job-list-remove"
        aria-label={`Remove ${draft ? "draft" : "saved job"}: ${label}`}
        onClick={() => setConfirm(true)}
      >
        Remove
      </button>
    );
  return (
    <span className="job-list-footer">
      <span>
        {draft ? "Remove this draft?" : "Remove this saved job?"} Any application stays in place.
      </span>
      <button type="button" disabled={busy} onClick={remove}>
        {busy ? "Removing…" : "Yes, remove"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setConfirm(false);
          setError("");
        }}
      >
        Cancel
      </button>
      {error && <span role="alert">{error}</span>}
    </span>
  );
}
