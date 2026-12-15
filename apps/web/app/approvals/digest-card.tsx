"use client";

import { useState } from "react";
import {
  DECLINE_MEANS,
  DIGEST_MEANS,
  DIGEST_TITLE,
  digestActions,
  digestLine,
  KIND_ICONS,
  KIND_WORDS,
  type QueueItem,
  waitedFor,
  whoFor,
} from "../../src/approvals";
import { Icon } from "../../src/icons";
import { AnswerPreview } from "./answer-preview";
import { RequestGrade } from "./request-grade";

// The daily digest (NS-353): quick items on one card, approved or turned down together through the
// Queue's own batch decide (the same undo window), each still open-able on its own. It decides
// nothing by itself: every choice is one of these buttons, and Approve waits until Paul has read
// every drafted answer on the card (`digestActions`). Its list is `digest-rows`, so the Queue's
// row keys (j/k) move only between the one-by-one rows.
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
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  if (items.length === 0) return null;
  const actions = digestActions(items, shown);
  return (
    <section className="card" aria-labelledby="digest-title">
      <h2 id="digest-title">{DIGEST_TITLE}</h2>
      <p className="muted">{digestLine(items.length)}</p>
      <p className="muted">{DIGEST_MEANS}</p>
      <ul className="queue-rest digest-rows">
        {items.map((item) => (
          <li key={item.requestId} className="queue-row">
            <span className="icon-chip">
              <Icon name={KIND_ICONS[item.kind]} />
            </span>
            <span className="queue-rest-text">
              <strong>{KIND_WORDS[item.kind]}</strong>
              {whoFor(item) ? <> for {whoFor(item)}</> : null} <RequestGrade item={item} />{" "}
              <span className="muted">waiting {waitedFor(item.requestedAt, now)}</span>
            </span>
            {/* One way in per row (#574 item 9c): an answer shows itself, the rest open alone. */}
            {item.kind === "answer" ? null : (
              <button type="button" className="quiet" onClick={() => onOpen(item.requestId)}>
                Look at this one
              </button>
            )}
            {item.kind === "answer" ? (
              <AnswerPreview
                requestId={item.requestId}
                onShown={(id) => setShown((s) => new Set([...s, id]))}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {declining ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
            onDecide(actions.ids, "reject", reason);
            setDeclining(false);
          }}
        >
          <label htmlFor="digest-reason">
            Why not {items.length === 1 ? "this one" : "these"}?
          </label>
          <p id="digest-reason-means" className="muted">
            {DECLINE_MEANS}
          </p>
          <input
            id="digest-reason"
            name="reason"
            className="field"
            maxLength={500}
            required
            aria-describedby="digest-reason-means"
          />
          <button type="submit" className="secondary" disabled={busy}>
            {actions.confirmDecline}
          </button>{" "}
          <button type="button" className="secondary" onClick={() => setDeclining(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <p className="decision-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy || !actions.approveReady}
              onClick={() => onDecide(actions.ids, "approve")}
            >
              {/* The check mark only once it can approve: before that the button says why it waits. */}
              {actions.approveReady ? <Icon name="check" /> : null}
              {actions.approve}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setDeclining(true)}
            >
              {actions.decline}
            </button>
          </p>
        </>
      )}
    </section>
  );
}
