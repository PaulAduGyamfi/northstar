"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../../../src/client-fetch";
import { RESUME_ACCEPT, savedResumeBody } from "../../../src/resume";
import { useResumeUpload } from "../../../src/resume-background";

import { ResumeMode } from "./resume-mode";

export function ResumeUpload() {
  const {
    selected,
    select,
    send,
    notice,
    busy,
    refresh,
    removingSaved,
    setRemovingSaved,
    dismiss,
  } = useResumeUpload();
  const { tone, message } = notice;
  const [removed, setRemoved] = useState(false);
  return (
    <>
      <ResumeMode />
      <SavedResume
        refresh={refresh}
        disabled={busy}
        onRemovingChange={(value) => {
          if (value && tone === "success") dismiss();
          setRemovingSaved(value);
        }}
      />
      <form
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {!selected && (
          <label>
            Choose your resume{" "}
            <input
              type="file"
              accept={RESUME_ACCEPT}
              disabled={busy || removingSaved}
              aria-describedby="resume-formats"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) {
                  select(file);
                  setRemoved(false);
                }
              }}
            />
          </label>
        )}
        <p id="resume-formats" className="muted">
          PDF (.pdf), Word (.docx), text (.txt), or Markdown (.md). Up to 5 MB. After you choose
          Add, you can keep working on other pages.
        </p>
        {selected && (
          <div className="resume-selection">
            <span>{selected.name}</span>
            <button
              type="button"
              disabled={busy || removingSaved}
              aria-label="Remove selected file"
              title="Remove selected file"
              onClick={() => {
                select(null);
                setRemoved(true);
              }}
            >
              <X size={18} aria-hidden="true" /> Remove selection
            </button>
          </div>
        )}
        <button type="submit" className="primary" disabled={busy || removingSaved || !selected}>
          {busy
            ? tone === "error"
              ? "Waiting for status"
              : "Working…"
            : tone === "review"
              ? "Add reviewed file"
              : tone === "error" && selected
                ? "Try again"
                : "Add"}
        </button>
        <p role="status" aria-live="polite" data-state={tone}>
          {(tone === "error" && !busy) || tone === "review"
            ? message
            : removed
              ? "Selection removed. Your saved resume is unchanged."
              : ""}
        </p>
      </form>
    </>
  );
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
