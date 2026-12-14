"use client";

import { CircleMinus, Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
  onKept,
}: {
  applicationId: string;
  kept: boolean;
  // Still being prepared, so a star changes what Northstar works on first (`mayStar`).
  canStar: boolean;
  // Whether to say it is starred here (the queue uses the icon alone).
  showKept?: boolean;
  // Told the removal's words and the application, for a list whose row disappears on its next
  // read (it offers "Put it back" there).
  onRemoved?: (words: string, applicationId: string) => void;
  // Told the star's new state after a good reply, for a list that reorders starred jobs.
  onKept?: (kept: boolean, applicationId: string) => void;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [removed, setRemoved] = useState(false);
  // The star as the last good reply left it (NS-431): a list that polls shows the server's value
  // only on its next read, so the button never says "Star it" beside "Starred". A new value from
  // the server takes over again.
  const [keptNow, setKeptNow] = useState(kept);
  useEffect(() => setKeptNow(kept), [kept]);

  async function post(
    path: string,
    body: Record<string, unknown>,
    words: (code: unknown) => string,
  ) {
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
      // A star change the server took ("changed" or "unchanged") is the state now.
      if (res.ok && path.endsWith("/keep") && "kept" in body && typeof body.kept === "boolean") {
        setKeptNow(body.kept);
        onKept?.(body.kept, applicationId);
      }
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
      {keptNow && canStar && showKept ? <p className="muted">{KEPT_LINE}</p> : null}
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
              className="queue-icon priority"
              aria-label={keptNow ? UNKEEP_BUTTON : KEEP_BUTTON}
              title={keptNow ? UNKEEP_BUTTON : KEEP_BUTTON}
              aria-pressed={keptNow}
              onClick={() =>
                post("/api/applications/keep", { applicationId, kept: !keptNow }, keepWords)
              }
            >
              <Star size={19} fill={keptNow ? "var(--star-yellow)" : "none"} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            className="queue-icon remove"
            aria-label={REMOVE_BUTTON}
            title={REMOVE_BUTTON}
            onClick={() => setAsking(true)}
          >
            <CircleMinus aria-hidden="true" size={21} />
          </button>
        </div>
      )}
      {/* A list told of the removal shows its words itself, once (NS-431). */}
      {message === null || (removed && onRemoved) ? null : (
        <p role="status" className="muted">
          {message}
        </p>
      )}
      {/* Paul's undo, right where he removed it (NS-417). Its answer replaces the removal's words
          (NS-431), so "Removed" never stands beside "Back in your queue". */}
      {removed && !onRemoved ? (
        <PutBack
          applicationId={applicationId}
          onDone={(words) => {
            setRemoved(false);
            setMessage(words);
          }}
        />
      ) : null}
    </div>
  );
}

// "Put it back" (NS-417): a job Paul removed goes back in his queue. Its answer shows here, and
// the page reloads to show where it stands.
export function PutBack({
  applicationId,
  line = null,
  onDone,
}: {
  applicationId: string;
  // Told the answer's words once it is back, for a page that shows them in place of its own
  // removal line (NS-431). Without it, the words show here.
  onDone?: (words: string) => void;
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
      if (res.ok && onDone) {
        onDone(putBackWords(code));
        router.refresh();
        return;
      }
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
