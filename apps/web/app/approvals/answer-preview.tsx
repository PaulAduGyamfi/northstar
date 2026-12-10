"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AnswerBody,
  answerEditProblem,
  answerEditResultWords,
  answerLines,
  MAX_ANSWER_TEXT,
} from "../../src/answer-draft";
import { editedRequestId } from "../../src/approvals";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";

// "Show the answer" for one answer request (NS-281 slice 3b): fetched only when Paul asks, shown as
// plain text. `onShown` lets the digest card know Paul has read it (NS-353).
// Since NS-203 slice 6 it also has "Edit": saving withdraws this request and files Paul's words as
// his own answer (POST /approvals/edit-answer), which waits for his OK. Approving and rejecting stay
// the queue's own buttons. `onEdited` lets the one-by-one card follow the new request; without it
// (the digest card) the queue reloads.
export function AnswerPreview({
  requestId,
  onShown,
  onEdited,
}: {
  requestId: string;
  onShown?: (requestId: string) => void;
  onEdited?: (newId: string, words: string) => void;
}) {
  const router = useRouter();
  const [answer, setAnswer] = useState<AnswerBody | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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
  async function save(original: string, edited: string) {
    // Checked here first, so an empty or unchanged answer never reaches the Gate.
    const problem = answerEditProblem(original, edited);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/approvals/edit-answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId, text: edited }),
      });
      const body: unknown = await res.json().catch(() => null);
      const code =
        body !== null && typeof body === "object" && "error" in body ? body.error : undefined;
      const words = answerEditResultWords(res.status, code);
      const newId = res.ok ? editedRequestId(body) : null;
      if (newId !== null && onEdited) {
        onEdited(newId, words);
        router.refresh();
        return;
      }
      setError(words);
      // Saved here with no card to follow, or already gone (a second click): this request is no
      // longer the waiting one, so the queue reloads.
      if (newId !== null || code === "not_pending") {
        setDraft(null);
        setAnswer(null);
        router.refresh();
      }
    } catch (e) {
      setError(isTimeout(e) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar.");
    } finally {
      setSaving(false);
    }
  }
  if (answer !== null && draft !== null) {
    return (
      <div className="muted">
        <label>
          Edit the answer (the question stays the same)
          <textarea
            value={draft}
            maxLength={MAX_ANSWER_TEXT}
            rows={6}
            className="full-width"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="preview-actions">
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => void save(answer.shortText, draft)}
          >
            Save the edit
          </button>
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
          {error ? <span role="status">{error}</span> : null}
        </div>
      </div>
    );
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
          <button type="button" className="secondary" onClick={() => setDraft(answer.shortText)}>
            Edit
          </button>
          {error ? <span role="status">{error}</span> : null}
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
