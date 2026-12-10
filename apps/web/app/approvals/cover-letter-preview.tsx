"use client";

import { useEffect, useState } from "react";
import { apiFetch, isTimeout } from "../../src/client-fetch";
import {
  HIDE_LETTER,
  LETTER_FAILED,
  LETTER_FRAME,
  LETTER_MISSING,
  LETTER_NOT_SAVED,
  LETTER_UNREADABLE,
  LetterBody,
  OPEN_LETTER,
  SHOW_LETTER,
} from "../../src/cover-letter-preview";
import { pdfBytes } from "../../src/resume-preview";

// "Show the cover letter" for one application request that sends Paul's own letter (NS-390 slice
// 2b): the PDF itself, fetched only when he asks. Shown from a blob: URL typed application/pdf,
// kept in this component only and revoked when it is hidden or the card goes; never a data: URL,
// storage or the page's URL. Read-only: approving stays the queue's own buttons.
// `onShown` (NS-390 slice 3): the letter reached the page, so a package sending one Northstar drafted
// may now be approved (the API holds the same rule).
export function CoverLetterPreview({
  requestId,
  onShown,
}: {
  requestId: string;
  onShown?: () => void;
}) {
  const [body, setBody] = useState<LetterBody | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One blob URL per shown PDF, revoked when it changes or the card unmounts.
  useEffect(() => {
    const bytes = body?.pdfBase64 ? pdfBytes(body.pdfBase64) : null;
    setUnreadable(Boolean(body?.pdfBase64) && bytes === null);
    if (bytes === null) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [body]);

  async function show() {
    setError(null);
    try {
      const res = await apiFetch(
        `/api/approvals/cover-letter?requestId=${encodeURIComponent(requestId)}`,
      );
      if (res.status === 404) {
        setError(LETTER_MISSING);
        return;
      }
      const parsed = res.ok ? LetterBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError(LETTER_FAILED);
        return;
      }
      setBody(parsed.data);
      if (parsed.data.pdfBase64 !== null) onShown?.();
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }

  if (body !== null) {
    return (
      <div className="resume-preview">
        {url !== null ? (
          <>
            <iframe className="resume-frame" src={url} title={LETTER_FRAME} />
            <p>
              <a href={url} target="_blank" rel="noopener noreferrer">
                {OPEN_LETTER}
              </a>
            </p>
          </>
        ) : null}
        {body.pdfBase64 === null ? (
          <p className="muted">{LETTER_NOT_SAVED}</p>
        ) : unreadable ? (
          <p className="muted">{LETTER_UNREADABLE}</p>
        ) : null}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setBody(null)}>
            {HIDE_LETTER}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        {SHOW_LETTER}
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
