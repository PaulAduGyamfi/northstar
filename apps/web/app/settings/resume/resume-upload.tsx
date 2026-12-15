"use client";

import { useRef, useState } from "react";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import {
  DocumentInspectionBody,
  dataUrlBase64,
  fileProblem,
  needsFileReview,
  READING,
  RESUME_ACCEPT,
  RESUME_TIMED_OUT,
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
  const [reviewed, setReviewed] = useState<File | null>(null);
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
      if (reviewed !== file && !/\.(txt|md)$/i.test(file.name)) {
        const checked = await apiFetch("/api/profile/resume-inspect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileName: file.name, contentBase64: content }),
        });
        const parsed = DocumentInspectionBody.safeParse(await checked.json());
        if (!checked.ok || !parsed.success) {
          setMessage("Could not check this file. Try again.");
          return;
        }
        const info = parsed.data;
        if (needsFileReview(file.name, info)) {
          const flags = [
            info.comments && "comments",
            info.hiddenText && "hidden text",
            info.metadata && "file details such as author names",
          ].filter(Boolean);
          setMessage(
            info.checked
              ? flags.length
                ? `This file may include ${flags.join(", ")}. These can travel with your resume. Choose a clean copy, or add this file after you check it.`
                : "No flagged Word content was found. This is not a full privacy check. Check your file, then add it."
              : "This file has not been checked for hidden content. Check it for comments and private details, then add it.",
          );
          setReviewed(file);
          return;
        }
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
      setMessage(isTimeout(error) ? RESUME_TIMED_OUT : UNREACHABLE);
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
        <input
          ref={input}
          type="file"
          accept={RESUME_ACCEPT}
          disabled={busy}
          onChange={() => {
            setReviewed(null);
            setMessage(null);
          }}
          required
        />
      </label>{" "}
      <button type="submit" className="primary" disabled={busy}>
        {reviewed ? "Add reviewed file" : "Add"}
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
