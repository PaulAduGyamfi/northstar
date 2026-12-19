"use client";

import { useState } from "react";
import { apiFetch } from "../../src/client-fetch";
import {
  EVIDENCE_BUSY,
  EVIDENCE_BUTTON,
  EVIDENCE_INTRO,
  EVIDENCE_TITLE,
  evidenceErrorWords,
  evidenceFileName,
  evidenceSavedWords,
  fetchEvidence,
} from "../../src/failure-evidence";

// Status's "Help with applications that stopped" (NS-550 slice 2, ADR-0089). The file is made only
// on Paul's click, into a blob: URL in this component that is revoked right after the click; never
// a data: URL, storage or the page URL. Its contents are never shown.
export function FailureEvidence() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await fetchEvidence(apiFetch);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      const url = URL.createObjectURL(new Blob([result.text], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = evidenceFileName(new Date());
      link.click();
      // Revoked once the click has handed the file to the browser: revoking in the same tick can
      // cancel the download in some browsers.
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage(evidenceSavedWords(result.items, result.days));
    } catch (caught) {
      setMessage(evidenceErrorWords(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="card" id="failure-evidence">
      <summary>{EVIDENCE_TITLE}</summary>
      {EVIDENCE_INTRO.map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
      <button type="button" onClick={download} disabled={busy}>
        {busy ? EVIDENCE_BUSY : EVIDENCE_BUTTON}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </details>
  );
}
