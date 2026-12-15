"use client";

import { useRef, useState } from "react";
import {
  dataUrlBase64,
  FILE_ACCEPT,
  FILES_CLOSED,
  FILES_INTRO,
  FILES_TITLE,
  type FileField,
  FileSaved,
  FilesView,
  fieldLine,
  fileProblem,
  fileResultWords,
  SENDING,
  UNREACHABLE,
} from "../../../src/application-files";
import { apiFetch } from "../../../src/client-fetch";

// "Files this job asks for" (#794 item 11, slice B): each upload the job's form asks for beside
// the resume and cover letter, with an Add per field while the application is still being made.
// The file stays in this page's memory only while it is sent; the page reads the stored day back
// from the API after a save, never a date made here.
export function ExtraFiles({
  applicationId,
  initial,
}: {
  applicationId: string;
  initial: FilesView;
}) {
  const [view, setView] = useState<FilesView>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reread() {
    const res = await apiFetch(`/api/applications/files?id=${encodeURIComponent(applicationId)}`, {
      method: "GET",
    });
    const fresh = FilesView.safeParse(await res.json().catch(() => null));
    if (res.ok && fresh.success) setView(fresh.data);
  }

  async function send(field: FileField, file: File) {
    const problem = fileProblem(file);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(SENDING);
    try {
      const content = dataUrlBase64(await readAsDataUrl(file));
      if (content === null) {
        setMessage(fileResultWords(400, null, "empty"));
        return;
      }
      const res = await apiFetch("/api/applications/files", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          applicationId,
          fieldName: field.fieldName,
          fileName: file.name,
          contentBase64: content,
        }),
      });
      const json: unknown = await res.json().catch(() => null);
      const body = res.ok ? FileSaved.safeParse(json) : null;
      const error = (json as { error?: unknown } | null)?.error;
      setMessage(
        fileResultWords(
          res.status,
          body?.success ? body.data : null,
          typeof error === "string" ? error : undefined,
        ),
      );
      if (res.ok) await reread();
    } catch {
      setMessage(UNREACHABLE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>{FILES_TITLE}</h2>
      <p>{view.open ? FILES_INTRO : FILES_CLOSED}</p>
      <ul className="typed-answers">
        {view.fields.map((field) => (
          <li key={field.fieldName}>
            <FileRow field={field} open={view.open} busy={busy} onSend={send} />
          </li>
        ))}
      </ul>
      {/* One message area that stays mounted, so a screen reader hears each change. */}
      <p role="status" aria-live="polite">
        {message ?? ""}
      </p>
    </section>
  );
}

function FileRow({
  field,
  open,
  busy,
  onSend,
}: {
  field: FileField;
  open: boolean;
  busy: boolean;
  onSend: (field: FileField, file: File) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="application-answer"
      onSubmit={(e) => {
        e.preventDefault();
        const file = input.current?.files?.[0];
        if (file) {
          void onSend(field, file).then(() => {
            if (input.current) input.current.value = "";
          });
        }
      }}
    >
      <p>{fieldLine(field)}</p>
      {open ? (
        <>
          <label>
            {field.label} (PDF, up to 5 MB){" "}
            <input ref={input} type="file" accept={FILE_ACCEPT} disabled={busy} required />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Add this file
          </button>
        </>
      ) : null}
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
