"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { editedRequestId } from "../../src/approvals";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  TICK_AND_APPROVE_BUTTON,
  TICK_BUTTON,
  TICK_INTRO,
  TickableBody,
  type TickableItem,
  tickBody,
  tickLabel,
  tickProblem,
  tickResultWords,
} from "../../src/generic-package";
import { REACH_FAILED } from "../../src/plain-words";
import panel from "./package-answers.module.css";

// Paul's ticks for an any-career-site application's later pages (NS-162 slice 3, ADR-0034 item 6):
// his saved answers to sensitive questions and (slice 3c) his approved written answers in full,
// offered as checkboxes under "Show the answers". Read
// only while the request waits (the API offers nothing otherwise), and shown only when there is
// something to tick. Adding them files an edit: the request is replaced by one that waits for his
// OK, so ticking never sends anything. Since NS-416 "Add them and approve" also approves that
// edited request as Paul, in one press, through the Queue's own decide (its undo window too): his
// tick and his approval are the same click, never a rule's.
export function LaterTicks({
  requestId,
  onEdited,
}: {
  requestId: string;
  onEdited: (newId: string, words: string, approve?: boolean) => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<TickableItem[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/approvals/generic-package/tickable?requestId=${encodeURIComponent(requestId)}`,
        );
        const parsed = res.ok ? TickableBody.safeParse(await res.json()) : null;
        // A failed read offers nothing: the application still goes as Paul sees it above.
        if (live) setItems(parsed?.success ? parsed.data.tickable : []);
      } catch {
        if (live) setItems([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [requestId]);

  async function add(approve: boolean) {
    const problem = tickProblem(ticked.size);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/approvals/tick-later", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Each ticked value as the page showed it, so a text changed since is refused.
        body: tickBody(
          requestId,
          (items ?? []).filter((item) => ticked.has(item.id)),
        ),
      });
      const answer: unknown = await res.json().catch(() => null);
      const code =
        answer !== null && typeof answer === "object" && "error" in answer
          ? answer.error
          : undefined;
      const words = tickResultWords(res.status, code);
      const newId = res.ok ? editedRequestId(answer) : null;
      if (newId !== null) {
        onEdited(newId, words, approve);
        if (!approve) router.refresh();
        return;
      }
      setError(words);
      if (code === "not_pending") router.refresh();
    } catch (e) {
      setError(isTimeout(e) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setSaving(false);
    }
  }

  if (items === null || items.length === 0) return null;
  return (
    <div className={panel.notice}>
      {TICK_INTRO.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {items.map((item) => (
        <label key={item.id} className={panel.option}>
          <input
            type="checkbox"
            aria-label={tickLabel(item)}
            checked={ticked.has(item.id)}
            disabled={saving}
            onChange={(e) => {
              const next = new Set(ticked);
              if (e.target.checked) next.add(item.id);
              else next.delete(item.id);
              setTicked(next);
            }}
          />
          <span className="pre-wrap">
            <strong>{item.question}</strong>
            {item.value}
          </span>
        </label>
      ))}
      <div className="preview-actions">
        <button
          type="button"
          className="secondary"
          disabled={saving}
          onClick={() => void add(false)}
        >
          {TICK_BUTTON}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={saving}
          onClick={() => void add(true)}
        >
          {TICK_AND_APPROVE_BUTTON}
        </button>
      </div>
      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
