"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  dayChoices,
  KIND_BY_DEFAULT,
  KIND_UNDO,
  KIND_WORDS,
  type KindKey,
  type KindState,
  kindSaveBody,
  kindSaveWords,
  SEND_WORDS,
} from "../../../src/send-for-me";

const REACH = "Northstar is not answering. Check that it is running, then try again.";

// One other kind's switch (ADR-0043, NS-352 slice 2): its words, a daily limit, and Turn on, Save
// or Turn off. A save goes only through the server's session route, which checks the rule with the
// Gate's own parser and keeps every other rule as it was.
export function KindSwitch({ kind, state }: { kind: KindKey; state: KindState }) {
  const router = useRouter();
  const words = KIND_WORDS[kind];
  // Strict to start, like the application rule: a few a day until Paul picks otherwise.
  const [limit, setLimit] = useState<number | null>(state.on ? state.maxPerDay : 3);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save(nextOn: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/send-for-me/kinds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: kindSaveBody(kind, nextOn, limit),
      });
      setMessage(kindSaveWords(res.status));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : `That did not save. ${REACH}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="feature-actions"
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
    >
      <h2>{words.title}</h2>
      <p className="feature-text feature-state">{state.on ? words.on : words.off}</p>
      {state.byDefault ? <p className="feature-text">{KIND_BY_DEFAULT}</p> : null}
      <p className="feature-text">{words.what}</p>
      <p className="feature-text">{words.limits}</p>
      <p className="feature-text">{KIND_UNDO}</p>
      <label>
        {SEND_WORDS.dayLabel}{" "}
        <select
          value={limit ?? "none"}
          onChange={(e) => setLimit(e.target.value === "none" ? null : Number(e.target.value))}
        >
          {dayChoices(limit).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
          <option value="none">{SEND_WORDS.noLimit}</option>
        </select>
      </label>
      <div className="preview-actions">
        <button type="submit" className="primary" disabled={busy}>
          {state.on ? SEND_WORDS.save : SEND_WORDS.turnOn}
        </button>
        {state.on ? (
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
      <p role="status">{message}</p>
    </form>
  );
}
