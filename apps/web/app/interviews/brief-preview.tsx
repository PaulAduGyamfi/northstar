"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { BriefBody, briefIntro, briefProblem, briefSections } from "../../src/interview-brief";
import { REACH_FAILED } from "../../src/plain-words";

// "Show the brief" for one confirmed interview (NS-283 slice 3b): fetched only when Paul asks,
// shown as plain text. Read-only: it changes nothing and sends nothing anywhere.
export function BriefPreview({ detectionId, what }: { detectionId: string; what: string }) {
  const [brief, setBrief] = useState<BriefBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  if (brief !== null) {
    return (
      <div className="brief">
        {briefIntro(brief).map((line) => (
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
          <button type="button" className="secondary" onClick={() => setBrief(null)}>
            Hide the brief
          </button>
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
