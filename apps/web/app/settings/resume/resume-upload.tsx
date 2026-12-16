"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../../src/client-fetch";
import { RESUME_ACCEPT, savedResumeBody } from "../../../src/resume";
import { useResumeUpload } from "../../../src/resume-background";

import { ResumeMode } from "./resume-mode";

export function ResumeUpload({ onSaved }: { onSaved?: () => void }) {
  const {
    selected,
    scan,
    setScan,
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
  // The app-wide upload survives navigation. Ignore an old success when reopening setup.
  const previousUpload = useRef(refresh);
  useEffect(() => {
    if (previousUpload.current === refresh) return;
    previousUpload.current = refresh;
    if (tone === "success") onSaved?.();
  }, [refresh, onSaved, tone]);
  return (
    <>
      {!onSaved && (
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
        </>
      )}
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
        {selected && scan && (
          <fieldset disabled={busy}>
            <legend>Check the text read from your PDF</legend>
            <label>
              Resume text
              <textarea
                rows={14}
                maxLength={40000}
                className="w-full"
                value={scan.text}
                onChange={(event) =>
                  setScan({ ...scan, text: event.target.value, confirmed: false })
                }
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={scan.confirmed}
                onChange={(event) => setScan({ ...scan, confirmed: event.target.checked })}
              />{" "}
              I checked this text against my PDF and approve it for profile extraction.
            </label>
            {scan.text.trim().length < 40 && (
              <p>Check the text. At least 40 characters are needed.</p>
            )}
          </fieldset>
        )}
        <button
          type="submit"
          className="primary"
          disabled={
            busy ||
            removingSaved ||
            !selected ||
            Boolean(scan && (!scan.confirmed || scan.text.trim().length < 40))
          }
        >
          {busy
            ? tone === "error"
              ? "Waiting for status"
              : "Working…"
            : tone === "review"
              ? "Add reviewed file"
              : tone === "error" && selected
                ? "Try again"
                : onSaved
                  ? "Add resume"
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
  const [tracks, setTracks] = useState<{ id: string; name: string; fileName: string }[]>([]);
  const [saved, setSaved] = useState<{
    sourceId: string;
    fileName: string;
    canName?: boolean;
  } | null>(null);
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
          setTracks(parsed.data.tracks ?? []);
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
  async function track(action: "name" | "activate" | "forget", id: string, name?: string) {
    if (disabled || removing) return;
    setRemoving(true);
    onRemovingChange(true);
    setMessage("Updating profiles…");
    try {
      const res = await apiFetch(
        "/api/profile/resume/track",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, id, name, current: saved?.sourceId ?? null }),
        },
        fetch,
        90000,
      );
      if (!res.ok) {
        setMessage(
          res.status === 409
            ? "Check that the name is unique and the current resume hasn’t changed. Refresh to try again."
            : "Couldn’t update profiles. Check the name and try again.",
        );
        return;
      }
      setReload((n) => n + 1);
    } catch {
      setMessage("Couldn’t confirm your change. Refresh to check which resume is active.");
    } finally {
      setRemoving(false);
      onRemovingChange(false);
    }
  }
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
        setTracks((old) => old.filter((t) => t.id !== saved.sourceId));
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
      {state === "ready" && !confirm && (
        <section className="resume-choices">
          <h3>Base resumes by role</h3>
          <p>
            Name this file before you add a new one. Only named profiles can be selected again. Your
            choice applies to new jobs across all roles. Existing application files stay the same.
          </p>
          {saved?.canName === false && <p>Upload a PDF or Word file to save a role track.</p>}
          {saved && saved.canName !== false && (
            <form
              key={saved.sourceId}
              onSubmit={(event) => {
                event.preventDefault();
                void track(
                  "name",
                  saved.sourceId,
                  String(new FormData(event.currentTarget).get("track")),
                );
              }}
            >
              <label>
                Role track{" "}
                <input
                  name="track"
                  required
                  maxLength={60}
                  disabled={disabled || removing}
                  placeholder="Product design"
                  defaultValue={tracks.find((t) => t.id === saved.sourceId)?.name ?? ""}
                />
              </label>
              <button type="submit" disabled={disabled || removing}>
                Save profile
              </button>
            </form>
          )}
          {tracks.map((t) => (
            <div className="choice-line" key={t.id}>
              <span>
                <strong>{t.name}</strong> · {t.fileName}
              </span>
              {t.id === saved?.sourceId ? (
                <strong>Active</strong>
              ) : (
                <button
                  type="button"
                  disabled={disabled || removing}
                  onClick={() => void track("activate", t.id)}
                >
                  Use this resume
                </button>
              )}
              <button
                type="button"
                disabled={disabled || removing}
                onClick={() => {
                  if (
                    window.confirm(
                      "Remove this profile from your list? You keep your files and current resume.",
                    )
                  )
                    void track("forget", t.id);
                }}
              >
                Forget profile
              </button>
            </div>
          ))}
        </section>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
