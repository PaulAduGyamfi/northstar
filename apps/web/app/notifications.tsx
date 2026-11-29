"use client";

import { useEffect, useState } from "react";
import {
  disablePush,
  enablePush,
  type PushBrowser,
  type PushKey,
  pushControl,
  pushedHere,
  readPushKey,
  supported,
} from "../src/push";

// "Turn on notifications" on Today (NS-193 slice 2, ADR-0032): a push tells Paul when an
// application needs his hands. Hidden in a browser without service workers or notifications.
// Since NS-296 one button, whose words follow this browser's state (`pushControl`).
function browser(): PushBrowser {
  return {
    serviceWorker: "serviceWorker" in navigator ? navigator.serviceWorker : null,
    requestPermission:
      typeof Notification === "function" ? () => Notification.requestPermission() : null,
  };
}

export function Notifications() {
  const [canPush, setCanPush] = useState(false);
  const [key, setKey] = useState<PushKey | null | undefined>(undefined);
  // undefined until the browser answers; null when it couldn't tell.
  const [here, setHere] = useState<boolean | null | undefined>(undefined);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Checked after the first render: the server has no navigator.
  useEffect(() => {
    setCanPush(supported(browser()));
    void readPushKey().then(setKey);
    void pushedHere(browser()).then(setHere);
  }, []);

  async function run(action: typeof enablePush) {
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await action(browser());
      // Success shows in the control's own line ("on" or "off in this browser"); only a problem
      // gets a message of its own.
      setMessage(outcome.ok ? null : { ok: false, text: outcome.message });
      setKey(await readPushKey());
      setHere(await pushedHere(browser()));
    } catch {
      // A browser call that threw outside the guarded steps: say so, never leave the buttons dead.
      setMessage({ ok: false, text: "Something went wrong in this browser. Try again." });
    } finally {
      setBusy(false);
    }
  }

  if (!canPush) return null;
  // Nothing to say until the first check answers: a wrong "off" would flash for a moment.
  const control = key === undefined || here === undefined ? null : pushControl(key, here);
  return (
    <div>
      {control && <p className="muted">{control.line}</p>}
      {control?.button && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => run(control.button?.action === "disable" ? disablePush : enablePush)}
        >
          {control.button.label}
        </button>
      )}
      {message && (
        <p className={message.ok ? "muted" : "error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
