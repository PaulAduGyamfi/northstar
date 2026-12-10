"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  PROFILE_SWITCH,
  PROFILE_WORDS,
  profileButton,
  profileReason,
  profileWords,
} from "../../../src/send-for-me";

// The built-in rule's switch (ADR-0050, NS-416): it only flips `agent:profile-send` through
// POST /system/kill-switches, as Status's Pause or resume does. `on` is null when Status couldn't
// be read, so the page never offers a button whose effect it can't say.
export function ProfileSwitch({ on }: { on: boolean | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function flip(now: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/system/kill-switches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subsystem: PROFILE_SWITCH,
          enabled: !now,
          reason: profileReason(now),
        }),
      });
      if (!res.ok) {
        setMessage(profileWords(res.status));
        return;
      }
      router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="feature-actions">
      <h2>{PROFILE_WORDS.title}</h2>
      <p className="feature-text feature-state">
        {on === null ? PROFILE_WORDS.unknown : on ? PROFILE_WORDS.on : PROFILE_WORDS.off}
      </p>
      <p className="feature-text">{PROFILE_WORDS.what}</p>
      <p className="feature-text">{PROFILE_WORDS.waits}</p>
      <p className="feature-text">{PROFILE_WORDS.limits}</p>
      <p className="feature-text">{PROFILE_WORDS.undo}</p>
      {on === null ? null : (
        <button type="button" disabled={busy} onClick={() => void flip(on)}>
          {profileButton(on)}
        </button>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
