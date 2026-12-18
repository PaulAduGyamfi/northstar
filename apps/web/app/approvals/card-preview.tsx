"use client";

import { useState } from "react";
import { type CardViewBody, cardLines, previewResult } from "../../src/career-dna-share";
import { apiFetch, isTimeout } from "../../src/client-fetch";

// "Show the card" for one career_dna_publish request (NS-525, ADR-0081 item 2): exactly the view
// stored with the request, fetched only when Paul asks and shown as plain text. The card's
// Approve waits until it has been shown (`mayApprove`).
export function CardPreview({ requestId, onShown }: { requestId: string; onShown: () => void }) {
  const [view, setView] = useState<CardViewBody["view"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function show() {
    setError(null);
    try {
      const res = await apiFetch(
        `/api/approvals/career-dna?requestId=${encodeURIComponent(requestId)}`,
      );
      const read = previewResult(res.status, res.ok ? await res.json().catch(() => null) : null);
      if ("error" in read) {
        setError(read.error);
        return;
      }
      setView(read.view);
      onShown();
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }
  if (view !== null) {
    return (
      <div className="muted">
        {cardLines(view).map((line, i) => (
          // Lines are in the card's fixed order and never reorder, so the index is a stable key.
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
          <p key={i}>{line}</p>
        ))}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setView(null)}>
            Hide the card
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        Show the card
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
