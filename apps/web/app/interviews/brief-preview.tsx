"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  BriefBody,
  briefIntro,
  briefProblem,
  briefSections,
  REFRESH_LABEL,
  RefreshedBody,
  refreshLink,
  refreshProblem,
  resumeLink,
  SITE_REFRESH_TIMEOUT_MS,
  type SiteResult,
  SUMMARIZE_LABEL,
  SUMMARY_TIMEOUT_MS,
  SummaryBody,
  type SummaryView,
  summaryProblem,
  summaryView,
} from "../../src/interview-brief";
import { REACH_FAILED } from "../../src/plain-words";

// "Show the brief" for one confirmed interview (NS-283 slice 3b): fetched only when Paul asks,
// shown as plain text. Read-only: it changes nothing and sends nothing anywhere. Slice 3c adds
// "Read the company's website": only when Paul presses it, the API reads the company's own home
// page (a web address he saved), keeps what it quotes and answers the brief built with it.
// Slice 6 adds "Summarize it", only while the summary setting is on: only when Paul presses it,
// AI sums the brief up in a few sentences, each shown with the brief lines it rests on.
export function BriefPreview({ detectionId, what }: { detectionId: string; what: string }) {
  const [brief, setBrief] = useState<BriefBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState<SiteResult | null>(null);
  // A link to where Paul can fix what stopped the last press, if there is one.
  const [fix, setFix] = useState<{ href: string; text: string } | null>(null);
  const [summary, setSummary] = useState<SummaryView | null>(null);
  // Which press is under way, so only its own button says it is working.
  const [working, setWorking] = useState<"site" | "summary" | null>(null);

  async function show() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/interviews/brief?detectionId=${encodeURIComponent(detectionId)}`,
      );
      const reply: unknown = await res.json().catch(() => null);
      const parsed = res.ok ? BriefBody.safeParse(reply) : null;
      if (!parsed?.success) {
        setError(briefProblem(res.status, (reply as { error?: unknown } | null)?.error));
        return;
      }
      setBrief(parsed.data);
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
      setWorking(null);
    }
  }

  async function readSite() {
    setBusy(true);
    setWorking("site");
    setError(null);
    setFix(null);
    try {
      const res = await apiFetch(
        "/api/interviews/brief/refresh",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ detectionId }),
        },
        fetch,
        SITE_REFRESH_TIMEOUT_MS,
      );
      const reply: unknown = await res.json().catch(() => null);
      const parsed = res.ok ? RefreshedBody.safeParse(reply) : null;
      if (!parsed?.success) {
        const code = (reply as { error?: unknown } | null)?.error;
        setError(refreshProblem(res.status, code));
        setFix(refreshLink(code));
        return;
      }
      setBrief(parsed.data.brief);
      setSite(parsed.data.site);
      // A summary of the old brief cites its lines by number: it no longer fits the new one.
      setSummary(null);
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
      setWorking(null);
    }
  }

  async function summarize() {
    setBusy(true);
    setWorking("summary");
    setError(null);
    setFix(null);
    try {
      const res = await apiFetch(
        "/api/interviews/brief/summary",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ detectionId }),
        },
        fetch,
        SUMMARY_TIMEOUT_MS,
      );
      const reply: unknown = await res.json().catch(() => null);
      const parsed = res.ok ? SummaryBody.safeParse(reply) : null;
      if (!parsed?.success) {
        setError(summaryProblem(res.status, (reply as { error?: unknown } | null)?.error));
        return;
      }
      setSummary(summaryView(parsed.data));
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
      setWorking(null);
    }
  }

  if (brief !== null) {
    const addResume = resumeLink(brief);
    return (
      <div className="brief">
        {briefIntro(brief, site).map((line) => (
          <p key={line} className="brief-intro muted">
            {line}
          </p>
        ))}
        {addResume ? (
          <p>
            <Link href={addResume.href}>{addResume.text}</Link>
          </p>
        ) : null}
        {summary ? (
          <section>
            <h3>In short</h3>
            {summary.note ? <p className="brief-intro muted">{summary.note}</p> : null}
            <ul>
              {summary.sentences.map((sentence, i) => (
                // The API's order, never reordered: two sentences may say the same words.
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
                <li key={i} className="brief-item">
                  <span>{sentence.text}</span>
                  {sentence.from.map((line) => (
                    // Cited lines are unique per sentence (summaryView drops repeats).
                    <span key={line} className="muted brief-source">
                      From the brief: {line}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {briefSections(brief).map((section) => (
          <section key={section.heading}>
            <h3>{section.heading}</h3>
            <ul className={section.chips ? "brief-chips" : undefined}>
              {section.items.map((item, i) => (
                // Lines come in the API's fixed order and never reorder, so the index is stable.
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
                <li key={i} className="brief-item">
                  <span>{item.text}</span>
                  {item.sources.map((source) => (
                    <span key={source} className="muted brief-source">
                      {source}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className="preview-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            aria-label={`${REFRESH_LABEL}: ${what}`}
            onClick={() => void readSite()}
          >
            {working === "site" ? "Reading the website…" : REFRESH_LABEL}
          </button>
          {brief.canSummarize ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              aria-label={`${SUMMARIZE_LABEL}: ${what}`}
              onClick={() => void summarize()}
            >
              {working === "summary" ? "Writing the summary…" : SUMMARIZE_LABEL}
            </button>
          ) : null}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setBrief(null);
              setSite(null);
              setSummary(null);
            }}
          >
            Hide the brief
          </button>
          {error ? <span role="status">{error}</span> : null}
          {fix ? <Link href={fix.href}>{fix.text}</Link> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button
        type="button"
        className="secondary"
        disabled={busy}
        aria-label={`Show the brief: ${what}`}
        onClick={() => void show()}
      >
        Show the brief
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
