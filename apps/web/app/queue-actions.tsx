"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import {
  KEEP_BUTTON,
  KEPT_LINE,
  keepWords,
  PUT_BACK_BUTTON,
  putBackWords,
  REMOVE_ASK,
  REMOVE_BUTTON,
  REMOVE_NO,
  REMOVE_YES,
  removeWords,
  UNKEEP_BUTTON,
} from "../src/queue-actions";

// "Star it" and "Remove from queue" on an application that hasn't gone out (NS-405 slice 2).
// Remove asks once more first: it can't be undone. Each answer shows here, then the page
// reloads to show where the application stands.
export function QueueActions({
  applicationId,
  kept,
  canStar,
  showKept = true,
  onRemoved,
}: {
  applicationId: string;
  kept: boolean;
  // Still being prepared, so a star changes what Northstar works on first (`mayStar`).
  canStar: boolean;
  // Whether to say it is starred here (a list row shows it in its own pill).
  showKept?: boolean;
  // Told the removal's words and the application, for a list whose row disappears on its next
  // read (it offers "Put it back" there).
  onRemoved?: (words: string, applicationId: string) => void;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [removed, setRemoved] = useState(false);

  async function post(path: string, body: object, words: (code: unknown) => string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const reply = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const code = res.ok ? (reply?.kept ?? reply?.result) : reply?.error;
      setMessage(words(code));
      // Once removed, the words stay up and the buttons go: reloading at once would drop this card
      // (the page no longer offers it) before Paul reads what it did. Anything else reloads.
      if (res.ok && code === "removed") {
        setRemoved(true);
        onRemoved?.(words(code), applicationId);
      } else router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : words(null));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <div className="queue-actions">
      {kept && canStar && showKept ? <p className="muted">{KEPT_LINE}</p> : null}
      {removed ? null : asking ? (
        <div className="queue-actions-row">
          <p className="queue-ask">{REMOVE_ASK}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => post("/api/applications/remove", { applicationId }, removeWords)}
          >
            {REMOVE_YES}
          </button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)}>
            {REMOVE_NO}
          </button>
        </div>
      ) : (
        <div className="queue-actions-row">
          {canStar ? (
            <button
              type="button"
              disabled={busy}
              aria-pressed={kept}
              onClick={() =>
                post("/api/applications/keep", { applicationId, kept: !kept }, keepWords)
              }
            >
              {kept ? UNKEEP_BUTTON : KEEP_BUTTON}
            </button>
          ) : null}
          <button type="button" disabled={busy} onClick={() => setAsking(true)}>
            {REMOVE_BUTTON}
          </button>
        </div>
      )}
      {message === null ? null : (
        <p role="status" className="muted">
          {message}
        </p>
      )}
      {/* Paul's undo, right where he removed it (NS-417). */}
      {removed && !onRemoved ? <PutBack applicationId={applicationId} /> : null}
    </div>
  );
}

// "Put it back" (NS-417): a job Paul removed goes back in his queue. Its answer shows here, and
// the page reloads to show where it stands.
export function PutBack({
  applicationId,
  line = null,
}: {
  applicationId: string;
  // A line above the button, when the page doesn't already say it was removed.
  line?: string | null;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function putBack() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/applications/put-back", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId }),
      });
      const reply = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const code = res.ok ? reply?.result : reply?.error;
      setMessage(putBackWords(code));
      if (res.ok) {
        setDone(true);
        router.refresh();
      }
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : putBackWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="queue-actions">
      {line === null ? null : <p className="muted">{line}</p>}
      {done ? null : (
        <div className="queue-actions-row">
          <button type="button" disabled={busy} onClick={putBack}>
            {PUT_BACK_BUTTON}
          </button>
        </div>
      )}
      {message === null ? null : (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </div>
  );
}
