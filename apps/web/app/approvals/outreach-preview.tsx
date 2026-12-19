"use client";

import { useState } from "react";
import { apiFetch, isTimeout } from "../../src/client-fetch";
import { noteLines, OutreachNoteBody } from "../../src/outreach";

// "Show the note" for one outreach request (NS-538): fetched only when Paul asks, shown as plain
// text with who it goes to and whether that address is a guess. Read-only: approving or rejecting
// stays the queue's own buttons, and Approve waits until this was shown (`onShown`).
export function OutreachPreview({
  requestId,
  onShown,
}: {
  requestId: string;
  onShown: () => void;
}) {
  const [note, setNote] = useState<OutreachNoteBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function show() {
    setError(null);
    try {
      const res = await apiFetch(
        `/api/approvals/outreach?requestId=${encodeURIComponent(requestId)}`,
      );
      if (res.status === 404) {
        setError("This note can't be shown. The person may have asked not to be written to.");
        return;
      }
      const parsed = res.ok ? OutreachNoteBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError("The note couldn't be read. Try again.");
        return;
      }
      setNote(parsed.data);
      onShown();
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }
  if (note !== null) {
    return (
      <div className="muted">
        {noteLines(note).map((line, i) => (
          // Lines are in a fixed order and never reorder, so the index is a stable key.
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
          <p key={i}>{line}</p>
        ))}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setNote(null)}>
            Hide the note
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        Show the note
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
