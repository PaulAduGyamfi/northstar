"use client";

import { useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  dataUrlBase64,
  fileProblem,
  READING,
  RESUME_ACCEPT,
  RESUME_TIMEOUT_MS,
  ResumeResult,
  resumeResultWords,
  UNREACHABLE,
} from "../../../src/resume";

// "Add your resume" (NS-299): pick a file, check it here, send it to the API's session endpoint
// and say what happened in plain words. The file stays in this page's memory only while it is
// sent; nothing is kept in the browser.
export function ResumeUpload() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function send(file: File) {
    const problem = fileProblem(file);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(READING);
    try {
      const content = dataUrlBase64(await readAsDataUrl(file));
      if (content === null) {
        setMessage(resumeResultWords(200, { outcome: "unreadable" }));
        return;
      }
      const res = await apiFetch(
        "/api/profile/resume",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileName: file.name, contentBase64: content }),
        },
        fetch,
        RESUME_TIMEOUT_MS,
      );
      const json: unknown = await res.json().catch(() => null);
      const body = res.ok ? ResumeResult.safeParse(json) : null;
      const error = (json as { error?: unknown } | null)?.error;
      setMessage(
        resumeResultWords(
          res.status,
          body?.success ? body.data : null,
          typeof error === "string" ? error : undefined,
        ),
      );
      if (input.current) input.current.value = "";
    } catch (error) {
      // Sending the same file again is safe: an unchanged resume stores nothing.
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : UNREACHABLE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const file = input.current?.files?.[0];
        if (file) void send(file);
      }}
    >
      <label>
        Your resume (PDF, Word or text, up to 5 MB){" "}
        <input ref={input} type="file" accept={RESUME_ACCEPT} disabled={busy} required />
      </label>{" "}
      <button type="submit" disabled={busy}>
        Add
      </button>
      {/* One message area that stays mounted, so a screen reader hears each change. */}
      <p role="status" aria-live="polite">
        {message ?? ""}
      </p>
    </form>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}
