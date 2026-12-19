"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { hasBrief } from "../../src/interview-brief";
import {
  DECISION_LABELS,
  decidedMessage,
  decideProblem,
  INTERVIEWS_INTRO,
  type InterviewDecision,
  type InterviewItem,
  interviewRow,
  waitingFirst,
} from "../../src/interviews";
import { JobGrade } from "../../src/job-grade";
import { REACH_FAILED } from "../../src/plain-words";
import { Monogram } from "../../src/ui";
import styles from "../inbox/inbox.module.css";
import { BriefPreview } from "./brief-preview";

const CHOICES: readonly InterviewDecision[] = ["confirmed", "dismissed"];

// Lists of detections (NS-240 slice 5), with one message area that stays mounted: deciding
// the last waiting one empties that list, and the words after the choice must still show. Waiting
// ones get Confirm and Dismiss; the API records the choice as Paul's, then the page says what it
// means and reloads the list.
export function Interviews({ items }: { items: InterviewItem[] }) {
  const router = useRouter();
  // Hydrate the server's UTC time before switching to the reader's calendar.
  const [zone, setZone] = useState("UTC");
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { waiting, decided } = waitingFirst(items);
  const confirmed = decided.filter((item) => item.decision === "confirmed");
  const dismissed = decided.filter((item) => item.decision === "dismissed");

  async function decide(item: InterviewItem, decision: InterviewDecision) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch("/api/interviews/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ detectionId: item.detectionId, decision }),
      });
      if (!res.ok) {
        const reply: unknown = await res.json().catch(() => null);
        const code = (reply as { error?: unknown } | null)?.error;
        setError(decideProblem(code));
        // Already decided or moved: the list on the server changed, so show it as it is now.
        if (code === "already_decided" || code === "superseded") router.refresh();
        return;
      }
      setMessage(decidedMessage(decision));
      router.refresh();
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  const list = (rows: InterviewItem[]) => (
    <ul className={styles.rows}>
      {rows.map((item) => {
        const row = interviewRow(item, zone);
        return (
          <li className={styles.invite} key={item.detectionId}>
            <div className={styles.status}>
              <span className="status-label">{row.status}</span>
              {item.fit ? <JobGrade score={item.fit.score} band={item.fit.band} /> : null}
            </div>
            <div className={styles.heading}>
              {item.company ? <Monogram name={item.company} /> : null}
              <strong>{row.what}</strong>
            </div>
            <span className="muted">
              {row.when}
              {zone === "UTC" ? " UTC" : ""} · {row.who}
            </span>
            {item.decision === null ? (
              <span className={styles.actions}>
                {CHOICES.map((decision) => (
                  <button
                    key={decision}
                    type="button"
                    className={decision === "confirmed" ? "primary" : "secondary"}
                    disabled={busy}
                    aria-label={`${DECISION_LABELS[decision]}: ${row.what}`}
                    onClick={() => void decide(item, decision)}
                  >
                    {DECISION_LABELS[decision]}
                  </button>
                ))}
              </span>
            ) : null}
            {hasBrief(item.decision) ? (
              <BriefPreview detectionId={item.detectionId} what={row.what} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {message || error ? (
        <div className="card">
          {message ? (
            <p className="muted" role="status">
              {message}
            </p>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {waiting.length > 0 && (
        <section className={`card ${styles.section}`} aria-labelledby="waiting">
          <h2 id="waiting">Waiting for you</h2>
          <p className={`muted ${styles.metadata}`}>{INTERVIEWS_INTRO}</p>
          {list(waiting)}
        </section>
      )}
      {confirmed.length > 0 && (
        <section className="card" aria-labelledby="confirmed">
          <h2 id="confirmed">Confirmed</h2>
          {list(confirmed)}
        </section>
      )}
      {dismissed.length > 0 && (
        <section className="card" aria-labelledby="dismissed">
          <h2 id="dismissed">Dismissed</h2>
          {list(dismissed)}
        </section>
      )}
    </>
  );
}
