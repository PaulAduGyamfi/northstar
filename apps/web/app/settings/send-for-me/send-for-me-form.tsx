"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  dayChoices,
  fitChoices,
  PreviewBody,
  previewLine,
  type Rule,
  SEND_WORDS,
  STARTING_RULE,
  saveBody,
  saveWords,
  wordChoices,
} from "../../../src/send-for-me";

const REACH = "Northstar is not answering. Check that it is running, then try again.";

// The rule's pickers, Save or Turn on/off, and "Check what it would have sent" (NS-326). Every
// change goes only through the server's session routes, which check the rule with the same code
// that decides each application; a change shows in the feed.
export function SendForMeForm({ on, rule }: { on: boolean; rule: Rule | null }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Rule>(rule ?? STARTING_RULE);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const set = (part: Partial<Rule>) => setDraft((d) => ({ ...d, ...part }));

  async function save(nextOn: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/send-for-me", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: saveBody(nextOn, draft),
      });
      setMessage(saveWords(res.status, nextOn));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : `That did not save. ${REACH}`);
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/send-for-me/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rule: draft }),
      });
      const parsed = res.ok ? PreviewBody.safeParse(await res.json()) : null;
      setMessage(
        parsed?.success
          ? previewLine(parsed.data)
          : "That check did not work. Try again in a minute.",
      );
    } catch {
      setMessage(`That check did not work. ${REACH}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="feature-actions"
      onSubmit={(e) => {
        e.preventDefault();
        // Save and Turn on both store the rule as on.
        void save(true);
      }}
    >
      <label>
        {SEND_WORDS.fitLabel}{" "}
        <select value={draft.minFit} onChange={(e) => set({ minFit: Number(e.target.value) })}>
          {fitChoices(draft.minFit).map((n) => (
            <option key={n} value={n}>
              {n} out of 100
            </option>
          ))}
        </select>
      </label>
      <label>
        {SEND_WORDS.answersLabel}{" "}
        <select
          value={draft.allowHighConfidenceAnswers ? "close" : "exact"}
          onChange={(e) => set({ allowHighConfidenceAnswers: e.target.value === "close" })}
        >
          <option value="exact">{SEND_WORDS.exactOnly}</option>
          <option value="close">{SEND_WORDS.closeToo}</option>
        </select>
      </label>
      <label>
        {SEND_WORDS.wordsLabel}{" "}
        <select
          value={draft.maxFreeTextWords}
          onChange={(e) => set({ maxFreeTextWords: Number(e.target.value) })}
        >
          {wordChoices(draft.maxFreeTextWords).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label>
        {SEND_WORDS.dayLabel}{" "}
        <select
          value={draft.maxPerDay ?? "none"}
          onChange={(e) =>
            set({ maxPerDay: e.target.value === "none" ? null : Number(e.target.value) })
          }
        >
          {dayChoices(draft.maxPerDay).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
          <option value="none">{SEND_WORDS.noLimit}</option>
        </select>
      </label>
      <div className="preview-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void check()}>
          {SEND_WORDS.check}
        </button>
        {/* The submit is the one main button: Save keeps it on with the new rule, Turn on starts
            it. Turn off stays outlined, so stopping it is never the action the eye goes to. */}
        <button type="submit" className="primary" disabled={busy}>
          {on ? SEND_WORDS.save : SEND_WORDS.turnOn}
        </button>
        {on ? (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void save(false)}
          >
            {SEND_WORDS.turnOff}
          </button>
        ) : null}
      </div>
      {/* One message area that stays mounted, so the refresh after a save keeps it on screen. */}
      <p role="status">{message}</p>
    </form>
  );
}
