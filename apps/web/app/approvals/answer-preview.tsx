"use client";

import { useState } from "react";
import { AnswerBody, answerLines } from "../../src/answer-draft";
import { apiFetch, isTimeout } from "../../src/client-fetch";

// "Show the answer" for one answer request (NS-281 slice 3b): fetched only when Paul asks, shown as
// plain text. Read-only: approving or rejecting stays the queue's own buttons.
// `onShown` lets the digest card know Paul has read it (NS-353).
export function AnswerPreview({
  requestId,
  onShown,
}: {
  requestId: string;
  onShown?: (requestId: string) => void;
}) {
  const [answer, setAnswer] = useState<AnswerBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function show() {
    setError(null);
    try {
      const res = await apiFetch(
        `/api/approvals/answer?requestId=${encodeURIComponent(requestId)}`,
      );
      if (res.status === 404) {
        setError("No draft is stored for this answer. Reject it to clear it.");
        return;
      }
      const parsed = res.ok ? AnswerBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError("The answer couldn't be read. Try again.");
        return;
      }
      setAnswer(parsed.data);
      onShown?.(requestId);
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }
  if (answer !== null) {
    return (
      <div className="muted">
        {answerLines(answer).map((line, i) => (
          // Lines are in a fixed order and never reorder, so the index is a stable key.
          // pre-wrap keeps the answer's line breaks, so Paul reads it laid out as it will be banked.
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
          <p key={i} className="pre-wrap">
            {line}
          </p>
        ))}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setAnswer(null)}>
            Hide the answer
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        Show the answer
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
