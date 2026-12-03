"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  boxOf,
  filledSamples,
  MAX_SAMPLE_CHARS,
  MAX_SAMPLES,
  MIN_SAMPLES,
  measureWords,
  samplesProblem,
} from "../../../src/voice-settings";

// Paul pastes 5 to 10 things he wrote (NS-324 slice 3), as `profile voice --save <files>` reads
// them. They are held in this form only while they are sent; the API measures them and keeps the
// counts and phrases, never the text. `main`: its button is the page's one main button, which it
// is only before the first measure (after that, saving the phrases is).
export function SamplesForm({ main }: { main: boolean }) {
  const router = useRouter();
  const [samples, setSamples] = useState<string[]>(() => Array(MIN_SAMPLES).fill(""));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const setAt = (i: number, text: string) =>
    setSamples(samples.map((s, j) => (j === i ? text : s)));

  async function measure() {
    const problem = samplesProblem(samples);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    // The boxes as they were sent, so a place in the answer names the right box.
    const sent = [...samples];
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/profile/voice/samples", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ samples: filledSamples(sent) }),
      });
      const body = (await res.json().catch(() => ({}))) as { phrases?: unknown; error?: unknown };
      setMessage(measureWords(res.status, body, (n) => boxOf(sent, n)));
      if (res.ok) {
        // The writing has done its job: clear it from the page.
        setSamples(Array(MIN_SAMPLES).fill(""));
        router.refresh();
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void measure();
      }}
    >
      <p className="muted">
        Paste {MIN_SAMPLES} to {MAX_SAMPLES} things you wrote yourself, one in each box.
      </p>
      {samples.map((text, i) => (
        // Boxes are only added or taken off the end, so the place is a steady key.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above.
        <div key={i}>
          <label htmlFor={`sample-${i}`}>Piece {i + 1}</label>
          <textarea
            id={`sample-${i}`}
            className="field"
            rows={4}
            maxLength={MAX_SAMPLE_CHARS}
            value={text}
            onChange={(e) => setAt(i, e.target.value)}
          />
        </div>
      ))}
      <div className="form-actions">
        {samples.length < MAX_SAMPLES ? (
          <button type="button" onClick={() => setSamples([...samples, ""])}>
            Add another box
          </button>
        ) : null}
        {samples.length > MIN_SAMPLES ? (
          <button type="button" onClick={() => setSamples(samples.slice(0, -1))}>
            Take off the last box
          </button>
        ) : null}
        <button type="submit" className={main ? "primary" : undefined} disabled={busy}>
          {busy ? "Measuring…" : "Measure my writing"}
        </button>
      </div>
      <div role="status" aria-live="polite">
        {message === null ? null : <p>{message}</p>}
      </div>
    </form>
  );
}
