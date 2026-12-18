"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  CHOICE_WORDS,
  liveLines,
  PREVIEWS_STAY,
  publishOpensWords,
  publishResult,
  SHARE_INTRO,
  SHARED_ONCE,
  type ShareChoice,
  type ShareStatus,
  shareCodeWords,
  TAKE_DOWN_CONFIRM,
} from "../../../src/career-dna-share";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import styles from "./card.module.css";

const OFF: Record<ShareChoice, boolean> = { employers: false, role_years: false, figures: false };

async function post(path: string, body: unknown): Promise<{ ok: boolean; reply: unknown }> {
  const res = await apiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, reply: await res.json().catch(() => null) };
}

// "Share your card" (NS-525, ADR-0081). Paul ticks what the card may show and asks to share it;
// that files a request for his OK in To approve and shares nothing. Once approved and past its
// undo time, Publish makes the link and shows it once. Take it down works at any time.
export function SharePanel({ status, linkBase }: { status: ShareStatus; linkBase: string }) {
  const router = useRouter();
  const [choices, setChoices] = useState(OFF);
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // One click key per press of "Ask to share", kept until the API answers, so a retry files once.
  const clickKey = useRef<string | null>(null);
  // The browser's clock only (`now` starts null), so the server's render never differs.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  async function act(run: () => Promise<string | null>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await run());
      router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : shareCodeWords(null));
    } finally {
      setBusy(false);
    }
  }

  const ask = () =>
    act(async () => {
      // A retry after a timeout reuses the key, so the server files once; if Paul changed the
      // ticks meanwhile, the first request stands, and To approve shows what it stored.
      clickKey.current ??= crypto.randomUUID();
      const { ok, reply } = await post("/api/career-dna/share/request", {
        choices,
        clickKey: clickKey.current,
      });
      clickKey.current = null;
      if (!ok) return shareCodeWords((reply as { error?: unknown } | null)?.error);
      return "Asked. Approve your card in To approve, then come back here to publish it.";
    });

  const publish = (decisionId: string) =>
    act(async () => {
      const { ok, reply } = await post("/api/career-dna/share/publish", { decisionId });
      if (!ok) return shareCodeWords((reply as { error?: unknown } | null)?.error);
      const result = publishResult(linkBase, reply);
      if ("message" in result) return result.message;
      // The API's own public page: Next never proxies it, so no proxy error can log a token.
      setLink(result.link);
      return null;
    });

  const takeDown = () =>
    act(async () => {
      setConfirming(false);
      const { ok } = await post("/api/career-dna/share/revoke", {});
      if (!ok) return shareCodeWords(null);
      setLink(null);
      return "Your card is down. Its link no longer works.";
    });

  const ready = status.ready;
  const opensAt = ready ? Date.parse(ready.effectiveAt) : Number.NaN;
  const canPublish = ready !== null && now !== null && now >= opensAt;

  return (
    <div className={styles.share}>
      <p>{SHARE_INTRO}</p>
      {status.live && liveLines(status.live).map((line) => <p key={line}>{line}</p>)}
      {link && (
        <div role="status">
          <p>{SHARED_ONCE}</p>
          <p>{PREVIEWS_STAY}</p>
          <p className={styles.shareLink}>{link}</p>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard
                ?.writeText(link)
                .catch(() => setMessage("Couldn't copy it. Select the link and copy it yourself."))
            }
          >
            Copy the link
          </button>
        </div>
      )}
      {status.waiting && (
        <p>
          Your card waits for your OK. <Link href="/approvals">Open it in To approve</Link>
        </p>
      )}
      {ready && (
        <div className="preview-actions">
          <button
            type="button"
            disabled={busy || !canPublish}
            aria-describedby={canPublish ? undefined : "publish-opens"}
            onClick={() => publish(ready.decisionId)}
          >
            Publish your card
          </button>
          {!canPublish && (
            <span className="muted" id="publish-opens">
              {(now !== null && publishOpensWords(ready.effectiveAt)) ||
                "You can publish it two minutes after your OK."}
            </span>
          )}
        </div>
      )}
      {!status.waiting && !ready && (
        <fieldset className={styles.shareChoices} disabled={busy}>
          <legend>What the card may show</legend>
          {CHOICE_WORDS.map((c) => (
            <label key={c.key}>
              <input
                type="checkbox"
                checked={choices[c.key]}
                onChange={(e) => setChoices({ ...choices, [c.key]: e.target.checked })}
              />{" "}
              {c.label}
            </label>
          ))}
          <button type="button" className={styles.shareAsk} onClick={ask}>
            {status.live ? "Share it again" : "Ask to share your card"}
          </button>
        </fieldset>
      )}
      {status.live && (
        <div className="preview-actions">
          {confirming ? (
            <>
              <span>{TAKE_DOWN_CONFIRM}</span>
              <button type="button" disabled={busy} onClick={takeDown}>
                Take it down
              </button>
              <button type="button" className="secondary" onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="secondary" onClick={() => setConfirming(true)}>
              Take the card down
            </button>
          )}
        </div>
      )}
      {message && (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </div>
  );
}

// Take the card down when its status can't be read: revoking is never refused (ADR-0081), so the
// button stays reachable. With no live card it changes nothing.
export function TakeDownAnyway() {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function takeDown() {
    setBusy(true);
    try {
      const { ok } = await post("/api/career-dna/share/revoke", {});
      setMessage(ok ? "Any live card is down. Its link no longer works." : shareCodeWords(null));
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : shareCodeWords(null));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" disabled={busy} onClick={takeDown}>
        Take any live card down
      </button>
      {message && <span role="status">{message}</span>}
    </div>
  );
}
