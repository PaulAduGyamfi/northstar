"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { secondsLeft, undoErrorWords, undoLabel } from "../../../src/approvals";
import { approvalStatus, approveErrorWords, UNDONE_LINE } from "../../../src/approve-one";
import { watchUndoClock } from "../../../src/auto-approved";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";

const Approved = z.object({ decisionId: z.string(), effectiveAt: z.string() });

// The one button that approves the request the page names (NS-325): only when Paul presses it,
// never on load. After it, the Queue's own undo countdown, through POST /approvals/undo.
export function ApproveButton({ requestId, label }: { requestId: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [approved, setApproved] = useState<z.infer<typeof Approved> | null>(null);
  const [undone, setUndone] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const left = approved ? secondsLeft(approved.effectiveAt, now) : 0;
  const counting = left > 0;
  useEffect(() => watchUndoClock(counting, setNow), [counting]);

  async function post(path: string, body: unknown): Promise<Response> {
    return apiFetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function approve() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await post("/api/approvals/approve", { requestId });
      const json: unknown = await res.json().catch(() => null);
      const ok = res.ok ? Approved.safeParse(json) : null;
      if (ok?.success) {
        setNow(Date.now());
        setApproved(ok.data);
      } else setMessage(approveErrorWords(res.status, (json as { error?: unknown } | null)?.error));
    } catch (e) {
      // A POST that timed out may still have gone through.
      setMessage(isTimeout(e) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (approved === null) return;
    setBusy(true);
    try {
      const res = await post("/api/approvals/undo", { decisionId: approved.decisionId });
      if (res.ok) {
        setUndone(true);
        setApproved(null);
      } else {
        const json: unknown = await res.json().catch(() => null);
        setMessage(undoErrorWords(res.status, (json as { error?: unknown } | null)?.error));
      }
    } catch {
      setMessage(REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (undone) return <p role="status">{UNDONE_LINE}</p>;
  if (approved !== null) {
    return (
      <div>
        <p role="status">{approvalStatus(left)}</p>
        {counting ? (
          <button type="button" className="secondary" onClick={() => void undo()} disabled={busy}>
            {undoLabel(left)}
          </button>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
      </div>
    );
  }
  return (
    <div>
      <button type="button" className="primary" onClick={() => void approve()} disabled={busy}>
        {label}
      </button>
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
