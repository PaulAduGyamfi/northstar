"use client";

import { useState } from "react";
import { COPIED, COPY_FAILED } from "../../../src/profile-kit";
import { NOT_READY, SAME_AS_INTRO, SAME_AS_TITLE, type SameAsResult } from "../../../src/same-as";
import styles from "./footprint.module.css";

// "Link your profiles together" (NS-560, VIS-004): the sameAs snippet for the candidate's own
// website, as text with a Copy button (never `.primary`), or what to save first. Nothing is
// written to the website: the candidate pastes it.
export function SameAsCard({ result }: { result: SameAsResult }) {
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
    <section aria-labelledby="same-as-title">
      <h2 id="same-as-title">{SAME_AS_TITLE}</h2>
      {result.ok ? (
        <>
          <p className="muted">{SAME_AS_INTRO}</p>
          <pre className={styles.snippet}>{result.snippet}</pre>
          <button type="button" className="secondary" onClick={() => void copy(result.snippet)}>
            Copy
          </button>
          <p className="muted" role="status" aria-live="polite">
            {note ?? ""}
          </p>
        </>
      ) : (
        <p className="muted">{NOT_READY[result.reason]}</p>
      )}
    </section>
  );
}
