"use client";

import { useRef, useState } from "react";
import { apiFetch } from "../../../src/client-fetch";
import {
  addedLine,
  dataUrlBase64,
  LETTER_ACCEPT,
  LetterSaved,
  LetterView,
  letterProblem,
  letterResultWords,
  NO_LETTER,
  REMOVED,
  removeResultWords,
  SENDING,
  UNREACHABLE,
} from "../../../src/cover-letter";

type Letter = { byteSize: number; setAt: string } | null;

// "Your cover letter" (NS-390 slice 2a): pick a PDF, check it here, send it to the API's session
// endpoint, and say what happened. The file stays in this page's memory only while it is sent.
export function CoverLetterForm({ initial }: { initial: Letter }) {
  const input = useRef<HTMLInputElement>(null);
  const [letter, setLetter] = useState<Letter>(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function send(file: File) {
    const problem = letterProblem(file);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(SENDING);
    try {
      const content = dataUrlBase64(await readAsDataUrl(file));
      if (content === null) {
        setMessage(letterResultWords(400, null, "empty"));
        return;
      }
      const res = await apiFetch("/api/profile/cover-letter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: file.name, contentBase64: content }),
      });
      const json: unknown = await res.json().catch(() => null);
      const body = res.ok ? LetterSaved.safeParse(json) : null;
      const error = (json as { error?: unknown } | null)?.error;
      setMessage(
        letterResultWords(
          res.status,
          body?.success ? body.data : null,
          typeof error === "string" ? error : undefined,
        ),
      );
      if (res.ok) await reread();
      if (input.current) input.current.value = "";
    } catch {
      setMessage(UNREACHABLE);
    } finally {
      setBusy(false);
    }
  }

  // The letter as the API now has it, so the page shows the stored day, never a guess.
  async function reread() {
    const res = await apiFetch("/api/profile/cover-letter", { method: "GET" });
    const view = LetterView.safeParse(await res.json().catch(() => null));
    if (res.ok && view.success) setLetter(view.data.letter);
  }

  async function remove() {
    setBusy(true);
    try {
      const res = await apiFetch("/api/profile/cover-letter/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const json = (await res.json().catch(() => null)) as { removed?: unknown } | null;
      const removed = typeof json?.removed === "boolean" ? json.removed : null;
      const words = removeResultWords(res.status, res.ok ? removed : null);
      setMessage(words);
      if (words === REMOVED) setLetter(null);
    } catch {
      setMessage(UNREACHABLE);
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
      <p>{letter === null ? NO_LETTER : addedLine(letter.setAt)}</p>
      <label>
        Your cover letter (PDF, up to 5 MB){" "}
        <input ref={input} type="file" accept={LETTER_ACCEPT} disabled={busy} required />
      </label>{" "}
      <button type="submit" className="primary" disabled={busy}>
        Add
      </button>{" "}
      {letter === null ? null : (
        <button type="button" disabled={busy} onClick={() => void remove()}>
          Remove
        </button>
      )}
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
