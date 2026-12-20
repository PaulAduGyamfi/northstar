"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  answerOf,
  CONSENT_LABEL,
  fileProblem,
  type PreviewReport,
  previewRequest,
  reportRows,
  TIMED_OUT_LINE,
  toBase64,
} from "../../../src/try-dna";
import styles from "./try.module.css";

// The upload and its answer. The file lives in this component only while it is sent: never
// storage, a cookie or the URL.
export function TryForm({ waitlist }: { waitlist: string | null }) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const [report, setReport] = useState<PreviewReport | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The form, and the button that had focus, give way to the report: move focus to its heading
  // so a keyboard and a screen reader land on it.
  useEffect(() => {
    if (report) heading.current?.focus();
  }, [report]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("resume");
    if (form.get("consent") !== "on") return setLine("Tick the box first.");
    if (!(file instanceof File) || file.size === 0) return setLine("Pick your resume first.");
    const problem = fileProblem(file);
    if (problem) return setLine(problem);
    setBusy(true);
    setLine("Reading your resume…");
    setReport(null);
    try {
      const request = previewRequest(file.name, toBase64(new Uint8Array(await file.arrayBuffer())));
      const response = await apiFetch(request.path, request.init, fetch, request.timeoutMs);
      const body: unknown = await response.json().catch(() => null);
      const answer = answerOf(response.status, body);
      if (answer.ok) {
        setLine(null);
        setReport(answer.view);
      } else setLine(answer.line);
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
        <h2 id="dna-result" ref={heading} tabIndex={-1} className={styles.resultTitle}>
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
          // A new tab, so leaving never costs the report: nothing is kept to come back to.
          <a className="link-arrow" href={waitlist} target="_blank" rel="noopener noreferrer">
            Save it to a Northstar profile
          </a>
        ) : null}
      </section>
    );
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="resume">Your resume (a PDF or a .docx Word file, up to 2 MB)</label>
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
