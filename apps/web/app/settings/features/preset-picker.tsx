"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  PRESET_COST,
  PRESET_PROMISE,
  PRESET_WORDS,
  PRESETS,
  type PresetKey,
  presetInUse,
  presetLine,
  presetSaveWords,
} from "../../../src/feature-settings";
import styles from "./feature-settings.module.css";

// How much Northstar does on its own (NS-351 slice 2): one choice that sets the switches below.
// It goes only through the server's session route, which stores every setting of the choice at
// once; any switch can still be changed after, and the page then says "Custom". No choice touches
// the auto-approve rule or a safety switch.
export function PresetPicker({ preset }: { preset: string | undefined }) {
  const router = useRouter();
  const inUse = presetInUse(preset);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function choose(next: PresetKey) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/features/preset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ preset: next }),
      });
      const changed = res.ok ? ((await res.json()) as { changed?: unknown }).changed : null;
      setMessage(presetSaveWords(res.status, typeof changed === "number" ? changed : null, next));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(
        isTimeout(error)
          ? TIMED_OUT_MESSAGE
          : "That did not save because Northstar is not answering. Check that it is running, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`card ${styles.presets}`} aria-labelledby="preset-heading">
      <h2 id="preset-heading">How much Northstar does for you</h2>
      <p className="feature-text feature-state">{presetLine(preset)}</p>
      <ul className={styles.presetList}>
        {PRESETS.map((p) => (
          <li key={p} className={`${styles.preset} ${p === inUse ? styles.presetInUse : ""}`}>
            <h3>{PRESET_WORDS[p].title}</h3>
            <p className="feature-text">{PRESET_WORDS[p].does}</p>
            {p === inUse ? (
              <p className="badge">In use</p>
            ) : (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                aria-label={`Use “${PRESET_WORDS[p].title}”`}
                onClick={() => void choose(p)}
              >
                Use this
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="feature-text">{PRESET_COST}</p>
      <p className="feature-text">{PRESET_PROMISE}</p>
      {/* One message area that stays mounted, so the refresh after a choice keeps it on screen. */}
      <p role="status">{message}</p>
    </section>
  );
}
