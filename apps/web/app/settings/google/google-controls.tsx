"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  connectWords,
  disconnectWords,
  type GoogleState,
  googleView,
  writeDisconnectWords,
  writeView,
} from "../../../src/google-connect";
import { REACH_FAILED } from "../../../src/plain-words";

// Connect and Disconnect (NS-320 slice 2). Connect asks the API for Google's link and sends the
// browser there; Google sends it back to the API, which sends it back to this page. Disconnect
// asks the API to tell Google and delete Northstar's copy. Nothing about the sign-in is kept here.
// `grant` picks the read sign-in (NS-320) or the drafts-and-prep-time one (NS-415): each has its
// own API routes, so one card never connects or disconnects the other.
export function GoogleControls({
  state,
  grant = "read",
  connectOnly = false,
}: {
  state: GoogleState;
  grant?: "read" | "write";
  connectOnly?: boolean;
}) {
  const base = grant === "read" ? "/api/settings/google" : "/api/settings/google/writes";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  // The day words are worked out in the browser only, so they never differ from the server's.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const view = (grant === "read" ? googleView : writeView)(state, now ?? new Date(0));
  const disconnected = grant === "read" ? disconnectWords : writeDisconnectWords;

  async function connect() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`${base}/connect`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => ({}))) as { url?: unknown };
      // Only Google's own sign-in page, never another address.
      if (res.ok && typeof body.url === "string" && body.url.startsWith(GOOGLE_AUTH)) {
        window.location.assign(body.url);
        return;
      }
      setMessage({ text: connectWords(res.status), failed: true });
    } catch (error) {
      setMessage({ text: isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED, failed: true });
    }
    setBusy(false);
  }

  async function disconnect() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`${base}/disconnect`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => ({}))) as { result?: unknown };
      const ok = res.ok && body.result !== "revoke_failed";
      setMessage({ text: disconnected(res.status, body.result), failed: !ok });
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage({ text: isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED, failed: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {view.lines.map((line) => (
        <p key={line}>{now === null && startsWithDay(line) ? `${line.split(" ")[0]}.` : line}</p>
      ))}
      {message !== null ? (
        <p
          className={message.failed ? "error" : "muted"}
          role={message.failed ? "alert" : "status"}
        >
          {message.text}
        </p>
      ) : null}
      {view.button !== null ? (
        <button type="button" className="primary" disabled={busy} onClick={() => void connect()}>
          {view.button}
        </button>
      ) : null}
      {!connectOnly && view.canDisconnect ? (
        <button type="button" disabled={busy} onClick={() => void disconnect()}>
          Disconnect
        </button>
      ) : null}
    </div>
  );
}

const GOOGLE_AUTH = "https://accounts.google.com/";

// A line naming the day it was connected: shown without the day until the browser knows today.
const startsWithDay = (line: string) =>
  line.startsWith("Connected ") || line.startsWith("Allowed ");
