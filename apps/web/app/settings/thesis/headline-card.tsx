"use client";

import { useState } from "react";
import {
  COPIED,
  COPY_FAILED,
  HEADLINE_NOTE,
  HEADLINE_STALE,
  HEADLINE_TITLE,
  type ThesisView,
} from "../../../src/thesis-settings";

// "Your LinkedIn headline" (NS-231, DX-009): the saved summary, word for word, with a Copy button
// only while the resume still backs it. Nothing is sent to LinkedIn (ADR-0003): Paul pastes it.
export function HeadlineCard({ headline }: { headline: NonNullable<ThesisView["headline"]> }) {
  const [note, setNote] = useState<string | null>(null);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote(COPIED);
    } catch {
      setNote(COPY_FAILED);
    }
  }

  return (
    <section aria-labelledby="headline-title">
      <h2 id="headline-title">{HEADLINE_TITLE}</h2>
      {headline.status === "ready" ? (
        <>
          <p className="muted">{HEADLINE_NOTE}</p>
          <p>{headline.text}</p>
          <button type="button" className="secondary" onClick={() => void copy(headline.text)}>
            Copy
          </button>
          <p className="muted" role="status">
            {note ?? ""}
          </p>
        </>
      ) : (
        <p className="muted">{HEADLINE_STALE}</p>
      )}
    </section>
  );
}
