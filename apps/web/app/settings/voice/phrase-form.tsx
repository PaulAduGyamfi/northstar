"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import { decision, initialChoices, reviewWords, type VoiceView } from "../../../src/voice-settings";

// Paul keeps or drops each phrase the measure found (NS-324 slice 3), as `profile voice review`
// does. Saving decides every phrase of this version; drafts use only the ones he keeps.
export function PhraseForm({ view }: { view: VoiceView }) {
  const router = useRouter();
  const newest = view.newest;
  const [choices, setChoices] = useState<Record<string, boolean>>(() => initialChoices(view));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (newest === null) return null;
  const phrases = newest.measures.phrases;

  async function save() {
    if (newest === null) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/profile/voice/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: newest.version, ...decision(phrases, choices) }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: unknown };
      setMessage(reviewWords(res.status, body));
      if (res.ok || res.status === 409) router.refresh();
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
        void save();
      }}
    >
      {phrases.length === 0 ? (
        <p>You don't repeat any phrases, so Northstar uses only the counts above.</p>
      ) : (
        <fieldset>
          <legend>Phrases you use a lot. Tick the ones Northstar may use.</legend>
          {phrases.map((phrase) => (
            <div key={phrase}>
              <label>
                <input
                  type="checkbox"
                  checked={choices[phrase] !== false}
                  onChange={(e) => setChoices({ ...choices, [phrase]: e.target.checked })}
                />
                {phrase}
              </label>
            </div>
          ))}
        </fieldset>
      )}
      <p className="muted">
        {newest.reviewed
          ? "Drafts follow your last choice. Save again to change it."
          : "Drafts don't use this yet. Save to start."}
      </p>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      <div role="status" aria-live="polite">
        {message === null ? null : <p>{message}</p>}
      </div>
    </form>
  );
}
