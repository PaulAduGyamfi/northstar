"use client";

import { useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  errorWords,
  fileProblem,
  resultLines,
  rowsLine,
  SENDING,
  TRACKER_ACCEPT,
  TrackerResult,
  TrackerView,
} from "../../../src/tracker-import";

// Pick a CSV, check it here, send its text once to the API's session endpoint, and say what
// happened in words. The file's text stays in this page's memory only while it is sent; nothing
// from it is ever shown back.
export function TrackerForm({ initialRows }: { initialRows: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState(initialRows);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  async function send(file: File) {
    const problem = fileProblem(file);
    if (problem !== null) {
      setLines([problem]);
      return;
    }
    setBusy(true);
    setLines([SENDING]);
    try {
      const text = await file.text();
      const res = await apiFetch("/api/pipeline/tracker", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: file.name, text }),
      });
      const json: unknown = await res.json().catch(() => null);
      const result = res.ok ? TrackerResult.safeParse(json) : null;
      if (result?.success) {
        setLines(resultLines(result.data));
        if (result.data.outcome !== "refused") await reread();
      } else {
        const error = (json as { error?: unknown } | null)?.error;
        setLines([errorWords(res.status, typeof error === "string" ? error : undefined)]);
      }
      if (input.current) input.current.value = "";
    } catch (error) {
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(false);
    }
  }

  // The count as the API now has it, never a guess made here. A failed read keeps the old count
  // and says nothing: the save's own answer stands, so Paul isn't told a stored file failed.
  async function reread() {
    try {
      const res = await apiFetch("/api/pipeline/tracker", { method: "GET" });
      const view = TrackerView.safeParse(await res.json().catch(() => null));
      if (res.ok && view.success) setRows(view.data.rows);
    } catch {
      // Left as it was.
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
      <p>{rowsLine(rows)}</p>
      <label>
        Your tracker (a CSV file){" "}
        <input ref={input} type="file" accept={TRACKER_ACCEPT} disabled={busy} required />
      </label>{" "}
      <button type="submit" disabled={busy}>
        Add tracker
      </button>
      {/* One message area that stays mounted, so a screen reader hears each change. */}
      <div role="status" aria-live="polite">
        {/* Each line is unique: it names its own line number or column. */}
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </form>
  );
}
