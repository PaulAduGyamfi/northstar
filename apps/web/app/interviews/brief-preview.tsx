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
  SITE_REFRESH_TIMEOUT_MS,
  type SiteResult,
} from "../../src/interview-brief";
import { REACH_FAILED } from "../../src/plain-words";

// "Show the brief" for one confirmed interview (NS-283 slice 3b): fetched only when Paul asks,
// shown as plain text. Read-only: it changes nothing and sends nothing anywhere. Slice 3c adds
// "Read the company's website": only when Paul presses it, the API reads the company's own home
// page (a web address he saved), keeps what it quotes and answers the brief built with it.
export function BriefPreview({ detectionId, what }: { detectionId: string; what: string }) {
  const [brief, setBrief] = useState<BriefBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState<SiteResult | null>(null);
  // A link to where Paul can fix what stopped the last press, if there is one.
  const [fix, setFix] = useState<{ href: string; text: string } | null>(null);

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
    }
  }

  async function readSite() {
    setBusy(true);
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
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (brief !== null) {
    return (
      <div className="brief">
        {briefIntro(brief, site).map((line) => (
          <p key={line} className="brief-intro muted">
            {line}
          </p>
        ))}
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
            {busy ? "Reading the website…" : REFRESH_LABEL}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setBrief(null);
              setSite(null);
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
