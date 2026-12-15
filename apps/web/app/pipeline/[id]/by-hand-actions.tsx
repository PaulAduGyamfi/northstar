"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  APPLIED_LABEL,
  appliedWords,
  BY_HAND_HINT,
  ByHandResumeBody,
  DOWNLOAD_LABEL,
  downloadWords,
} from "../../../src/by-hand";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { pdfBytes, WORD_MIME } from "../../../src/resume-preview";

// A job Paul applies to himself (NS-393 slice 2): download the resume made for it, then say he
// applied. The file is made into a blob: URL in this component only and revoked right after the
// click; never a data: URL, storage or the page URL.
export function ByHandActions({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function download() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(
        `/api/applications/by-hand-resume?id=${encodeURIComponent(applicationId)}`,
        { cache: "no-store" },
      );
      const reply: unknown = await res.json().catch(() => null);
      const body = res.ok ? ByHandResumeBody.safeParse(reply) : null;
      const docx = body?.success && body.data.fileName.endsWith(".docx");
      const bytes = body?.success ? pdfBytes(body.data.pdfBase64, docx) : null;
      if (!body?.success || bytes === null) {
        setMessage(downloadWords((reply as { error?: unknown } | null)?.error));
        return;
      }
      const url = URL.createObjectURL(
        new Blob([bytes], { type: docx ? WORD_MIME : "application/pdf" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = body.data.fileName;
      link.click();
      // Revoked once the click has handed the file to the browser: revoking in the same tick can
      // cancel the download in some browsers.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : downloadWords(null));
    } finally {
      setBusy(false);
    }
  }

  async function applied() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/applications/applied-by-hand", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId }),
      });
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { result?: unknown } | null)?.result
        : (reply as { error?: unknown } | null)?.error;
      setMessage(appliedWords(code));
      if (res.ok) {
        setDone(true);
        router.refresh();
      } else if (code === "not_waiting" || code === "not_found") router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : appliedWords(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="by-hand-actions">
      <p>{BY_HAND_HINT}</p>
      <div className="preview-actions">
        <button type="button" disabled={busy} onClick={download}>
          {DOWNLOAD_LABEL}
        </button>
        <button type="button" disabled={busy || done} onClick={applied}>
          {APPLIED_LABEL}
        </button>
      </div>
      {message === null ? null : (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </div>
  );
}
