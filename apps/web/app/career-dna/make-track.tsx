"use client";

import Link from "next/link";
import { useState } from "react";
import { addTrackWords, MAKE_TRACK } from "../../src/career-directions";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import styles from "./career-dna.module.css";

// "Make it a growth track" on one "What to build next" row (NS-130 slice 14, DNA-006). Only this
// click stores anything: the API adds it as a track to start later, through the same checks as
// "Your skills and projects". The row stays until the next visit, when the suggestion it covers
// leaves the list.
export function MakeTrack({ name, type }: { name: string; type: "project" | "skill" }) {
  const [message, setMessage] = useState<{ text: string; toTracks: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function add() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/growth/tracks/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, type }),
      });
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { status?: unknown } | null)?.status
        : (reply as { error?: unknown } | null)?.error;
      setMessage(addTrackWords(code));
      if (res.ok) setDone(true);
    } catch (caught) {
      setMessage(
        isTimeout(caught) ? { text: TIMED_OUT_MESSAGE, toTracks: true } : addTrackWords(null),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.makeTrack}>
      <button
        type="button"
        disabled={busy || done}
        aria-label={`${MAKE_TRACK}: ${name}`}
        onClick={add}
      >
        {MAKE_TRACK}
      </button>
      {message === null ? null : (
        <p role="status" className="muted">
          {message.text}{" "}
          {message.toTracks ? <Link href="/grow/tracks">See your skills and projects</Link> : null}
        </p>
      )}
    </div>
  );
}
