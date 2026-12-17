"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { PLAIN_EMAIL_WORDS, plainEmailSaveWords } from "../../../src/plain-email";

const REACH = "Northstar is not answering. Check that it is running, then try again.";

// The plain email switch (NS-479): one button that flips Paul's choice through the session route.
export function PlainEmailSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save(next: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/plain-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      setMessage(plainEmailSaveWords(res.status));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : `That did not save. ${REACH}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="feature-actions">
      <p className="feature-text feature-state">
        {on ? PLAIN_EMAIL_WORDS.on : PLAIN_EMAIL_WORDS.off}
      </p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.what}</p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.loses}</p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.more}</p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.status}</p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.when}</p>
      <p className="feature-text">{PLAIN_EMAIL_WORDS.accounts}</p>
      <div className="preview-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void save(!on)}>
          {on ? PLAIN_EMAIL_WORDS.turnOff : PLAIN_EMAIL_WORDS.turnOn}
        </button>
      </div>
      {message ? (
        <p className="feature-text" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
