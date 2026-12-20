"use client";

import { ArrowRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  answerOf,
  CONSENT_LABEL,
  fileProblem,
  type PreviewReport,
  reportRows,
  toBase64,
} from "../../../src/try-dna";
import styles from "./try.module.css";

// The API waits for the parse and the model (ADR-0086: 5 s and 30 s), so the browser waits longer
// than apiFetch's usual 15 s.
const UPLOAD_TIMEOUT_MS = 75_000;
const TIMED_OUT_LINE = "No answer in time. Nothing was kept. Try again in a few minutes.";

// The upload and its answer. The file lives in this component only while it is sent: never
// storage, a cookie or the URL.
export function TryForm({ waitlist }: { waitlist: string | null }) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const [report, setReport] = useState<PreviewReport | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("resume");
    if (form.get("consent") !== "on") return setLine("Tick the box first.");
    if (!(file instanceof File) || file.size === 0) return setLine("Pick your resume first.");
    const problem = fileProblem(file);
    if (problem) return setLine(problem);
    setBusy(true);
    setLine(null);
    setReport(null);
    try {
      const contentBase64 = toBase64(new Uint8Array(await file.arrayBuffer()));
      const response = await apiFetch(
        "/api/try/career-dna",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileName: file.name, contentBase64, consent: true }),
        },
        fetch,
        UPLOAD_TIMEOUT_MS,
      );
      const body: unknown = await response.json().catch(() => null);
      const answer = answerOf(response.status, body);
      if (answer.ok) setReport(answer.view);
      else setLine(answer.line);
    } catch (error) {
      // Nothing is kept either way, so a reload shows nothing: say so plainly, never that the
      // upload did nothing (the model may have read it).
      setLine(isTimeout(error) ? TIMED_OUT_LINE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (report) {
    return (
      <section aria-labelledby="dna-result">
        <h2 id="dna-result" className={styles.resultTitle}>
          {report.archetype ?? "Your strengths"}
        </h2>
        <ul className={styles.rows}>
          {reportRows(report).map((row) => (
            <li key={row.name}>
              <span>{row.name}</span>
              <span className="status-label">{row.band}</span>
            </li>
          ))}
        </ul>
        <p className="muted">{report.footer}</p>
        {waitlist ? (
          <a className="link-arrow" href={waitlist} rel="noopener noreferrer">
            Save it to a Northstar profile <ArrowRight size={16} aria-hidden="true" />
          </a>
        ) : null}
      </section>
    );
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="resume">Your resume (PDF or Word, up to 2 MB)</label>
      <input
        id="resume"
        name="resume"
        type="file"
        accept=".pdf,.docx"
        className="field"
        disabled={busy}
      />
      <label className={styles.consentBox}>
        <input type="checkbox" name="consent" disabled={busy} />
        {CONSENT_LABEL}
      </label>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Reading your resume…" : "Show my Career DNA"}
      </button>
      <p role="status" aria-live="polite" className={styles.line}>
        {line}
      </p>
    </form>
  );
}
