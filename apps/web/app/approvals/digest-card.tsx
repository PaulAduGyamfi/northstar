"use client";

import { useState } from "react";
import {
  DIGEST_MEANS,
  DIGEST_TITLE,
  digestLine,
  KIND_ICONS,
  KIND_WORDS,
  type QueueItem,
  waitedFor,
  whoFor,
} from "../../src/approvals";
import { Icon } from "../../src/icons";

// The daily digest (NS-353): everyday items on one card, approved or turned down together through
// the Queue's own batch decide (the same undo window), each still open-able on its own. It decides
// nothing by itself: every choice is one of these buttons.
export function DigestCard({
  items,
  now,
  busy,
  onOpen,
  onDecide,
}: {
  items: readonly QueueItem[];
  now: number;
  busy: boolean;
  onOpen: (requestId: string) => void;
  onDecide: (ids: string[], decision: "approve" | "reject", reason?: string) => void;
}) {
  const [declining, setDeclining] = useState(false);
  if (items.length === 0) return null;
  const ids = items.map((i) => i.requestId);
  const all = items.length === 1 ? "it" : `all ${items.length}`;
  return (
    <section className="card" aria-labelledby="digest-title">
      <h2 id="digest-title">{DIGEST_TITLE}</h2>
      <p className="muted">{digestLine(items.length)}</p>
      <p className="muted">{DIGEST_MEANS}</p>
      <ul className="queue-rest">
        {items.map((item) => (
          <li key={item.requestId} className="queue-row">
            <span className="icon-chip">
              <Icon name={KIND_ICONS[item.kind]} />
            </span>
            <span className="queue-rest-text">
              <strong>{KIND_WORDS[item.kind]}</strong>
              {whoFor(item) ? <> for {whoFor(item)}</> : null}{" "}
              <span className="muted">waiting {waitedFor(item.requestedAt, now)}</span>
            </span>
            <button type="button" className="quiet" onClick={() => onOpen(item.requestId)}>
              Look at this one
            </button>
          </li>
        ))}
      </ul>
      {declining ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
            onDecide(ids, "reject", reason);
            setDeclining(false);
          }}
        >
          <label htmlFor="digest-reason">
            Why not {items.length === 1 ? "this one" : "these"}?
          </label>
          <input id="digest-reason" name="reason" className="field" maxLength={500} required />
          <button type="submit" className="secondary" disabled={busy}>
            Turn down {all}
          </button>{" "}
          <button type="button" className="secondary" onClick={() => setDeclining(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <p className="decision-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => onDecide(ids, "approve")}
          >
            <Icon name="check" />
            Approve {all}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => setDeclining(true)}
          >
            Turn down {all}…
          </button>
        </p>
      )}
    </section>
  );
}
