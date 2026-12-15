"use client";

import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import { watchMotion } from "../../../src/motion-visibility";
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
  resumeSaved,
  savedResumeBody,
  UNREACHABLE,
} from "../../../src/resume";

// "Add your resume" (NS-299): pick a file, check it here, send it to the API's session endpoint
// and say what happened in plain words. The file stays in this page's memory only while it is
// sent; nothing is kept in the browser.
export function ResumeUpload() {
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<File | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [tone, setTone] = useState<"idle" | "working" | "review" | "success" | "error">("idle");
  const [reviewed, setReviewed] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [removingSaved, setRemovingSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function send(file: File) {
    if (busy || removingSaved) return;
    const problem = fileProblem(file);
    if (problem !== null) {
      setTone("error");
      setMessage(problem);
      return;
    }
    setBusy(true);
    setTone("working");
    setMessage(READING);
    try {
      const content = dataUrlBase64(await readAsDataUrl(file));
      if (content === null) {
        setTone("error");
        setMessage(resumeResultWords(200, { outcome: "unreadable" }));
        return;
      }
      if (reviewed !== file && !/\.(txt|md)$/i.test(file.name)) {
        setMessage("Checking your file…");
        const checked = await apiFetch("/api/profile/resume-inspect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileName: file.name, contentBase64: content }),
        });
        const parsed = DocumentInspectionBody.safeParse(await checked.json());
        if (!checked.ok || !parsed.success) {
          setTone("error");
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
          setTone("review");
          setReviewed(file);
          return;
        }
      }
      setMessage("Uploading and reading your resume… This can take a few minutes.");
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
      const saved = resumeSaved(res.status, body?.success ? body.data : null);
      setTone(saved ? "success" : "error");
      if (saved) {
        if (input.current) input.current.value = "";
        setSelected(null);
        setReviewed(null);
        setRefresh((n) => n + 1);
      }
    } catch (error) {
      setTone("error");
      setMessage(isTimeout(error) ? RESUME_TIMED_OUT : UNREACHABLE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SavedResume refresh={refresh} disabled={busy} onRemovingChange={setRemovingSaved} />
      <form
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          const file = input.current?.files?.[0];
          if (file) void send(file);
        }}
      >
        <label>
          Choose your resume{" "}
          <input
            ref={input}
            type="file"
            accept={RESUME_ACCEPT}
            disabled={busy || removingSaved}
            aria-describedby="resume-formats"
            onChange={(event) => {
              setSelected(event.currentTarget.files?.[0] ?? null);
              setTone("idle");
              setReviewed(null);
              setMessage(null);
            }}
            required
          />
        </label>
        <p id="resume-formats" className="muted">
          PDF (.pdf), Word (.docx), text (.txt), or Markdown (.md). Up to 5 MB.
        </p>
        {selected && (
          <button
            type="button"
            disabled={busy || removingSaved}
            aria-label="Remove selected file"
            title="Remove selected file"
            onClick={() => {
              if (input.current) input.current.value = "";
              setSelected(null);
              setReviewed(null);
              setTone("idle");
              setMessage("Selection removed. Your saved resume is unchanged.");
            }}
          >
            <X size={18} aria-hidden="true" /> Remove selection
          </button>
        )}
        <button type="submit" className="primary" disabled={busy || removingSaved || !selected}>
          {busy ? (
            <>
              <span ref={watchMotion} className="progress-spinner" aria-hidden="true" /> Working…
            </>
          ) : reviewed ? (
            "Add reviewed file"
          ) : tone === "error" ? (
            "Try again"
          ) : (
            "Add"
          )}
        </button>
        {/* One message area that stays mounted, so a screen reader hears each change. */}
        <p role="status" aria-live="polite" data-state={tone}>
          {tone === "success" && <Check size={18} aria-hidden="true" />}
          {tone === "error" && "Could not complete upload. "}
          {message ?? ""}
        </p>
      </form>
    </>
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

function SavedResume({
  refresh,
  disabled,
  onRemovingChange,
}: {
  refresh: number;
  disabled: boolean;
  onRemovingChange: (value: boolean) => void;
}) {
  const [saved, setSaved] = useState<{ sourceId: string; fileName: string } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh after upload or an explicit reload.
  useEffect(() => {
    let active = true;
    setState("loading");
    setConfirm(false);
    setMessage("");
    void apiFetch("/api/profile/resume")
      .then(async (res) => {
        const parsed = savedResumeBody.safeParse(await res.json());
        if (!res.ok || !parsed.success) throw new Error("unavailable");
        if (active) {
          setSaved(parsed.data.resume);
          setState("ready");
        }
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [refresh, reload]);
  async function remove() {
    if (!saved || removing || disabled) return;
    onRemovingChange(true);
    setRemoving(true);
    setMessage("Removing saved resume…");
    try {
      const res = await apiFetch("/api/profile/resume/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceId: saved.sourceId }),
      });
      const body: unknown = await res.json().catch(() => null);
      const result = (body as { result?: unknown } | null)?.result;
      if (res.ok && (result === "removed" || result === "already")) {
        setSaved(null);
        setConfirm(false);
        setMessage(
          "Saved resume removed. Add a resume before preparing new applications. Existing application attachments and history are kept.",
        );
      } else if (res.status === 409) {
        setState("error");
        setConfirm(false);
        setMessage("Your saved resume changed. Reload it before removing anything.");
      } else {
        setMessage("Could not remove your saved resume. Try again.");
      }
    } catch {
      setMessage("Could not confirm removal. Reload to check your saved resume.");
    } finally {
      setRemoving(false);
      onRemovingChange(false);
    }
  }
  return (
    <section aria-label="Saved resume">
      <h2>Saved resume</h2>
      {state === "loading" ? (
        <p role="status">Loading saved resume…</p>
      ) : state === "error" ? (
        <p>
          Could not load your saved resume.{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)}>
            Reload
          </button>
        </p>
      ) : saved ? (
        <>
          <p>{saved.fileName}</p>
          {confirm ? (
            <>
              <p>
                Remove this resume from your active profile? Future applications need a new upload.
                Existing application attachments and history are kept.
              </p>
              <button type="button" disabled={disabled || removing} onClick={() => void remove()}>
                {removing ? "Removing…" : "Remove saved resume"}
              </button>
              <button type="button" disabled={removing} onClick={() => setConfirm(false)}>
                Keep resume
              </button>
            </>
          ) : (
            <button type="button" disabled={disabled} onClick={() => setConfirm(true)}>
              <X size={18} aria-hidden="true" /> Remove saved resume
            </button>
          )}
        </>
      ) : (
        <p>No active resume saved.</p>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
