"use client";

import { ScanEye } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  BROWSER_SAW_WORDS,
  BrowserSawBody,
  leadLine,
  pngBytes,
  stepLines,
} from "../../../src/browser-saw";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import { BROWSER_SAW_ID } from "../../../src/handoffs";
import previewStyles from "../../approvals/resume-preview.module.css";
import styles from "./browser-saw.module.css";

// "What the browser saw" (NS-358): fetched only when Paul asks. The picture is shown from a blob:
// URL kept in this component only and revoked when it is hidden or the page goes; never a data:
// URL, storage or the page's URL. It may show what was typed into the form, so it stays here.
export function BrowserSaw({ applicationId }: { applicationId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const request = useRef(0);
  const [body, setBody] = useState<BrowserSawBody | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // One blob URL per shown picture, revoked when it changes or the section unmounts.
  useEffect(() => {
    const bytes = body?.screenshotBase64 ? pngBytes(body.screenshotBase64) : null;
    if (bytes === null) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [body]);

  async function show() {
    const attempt = ++request.current;
    setMessage(null);
    try {
      const res = await apiFetch(
        `/api/applications/diagnostic?id=${encodeURIComponent(applicationId)}`,
      );
      if (attempt !== request.current) return;
      if (res.status === 404) {
        setMessage(BROWSER_SAW_WORDS.nothing);
        return;
      }
      const parsed = res.ok ? BrowserSawBody.safeParse(await res.json()) : null;
      if (attempt !== request.current) return;
      if (!parsed?.success) {
        setMessage(BROWSER_SAW_WORDS.unreadable);
        return;
      }
      setBody(parsed.data);
    } catch (e) {
      if (attempt === request.current) {
        setMessage(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
      }
    }
  }

  return (
    <section className={styles.preview} id={BROWSER_SAW_ID}>
      <button
        ref={trigger}
        type="button"
        className={previewStyles.card}
        aria-haspopup="dialog"
        aria-label={BROWSER_SAW_WORDS.show}
        onClick={() => {
          dialog.current?.showModal();
          void show();
        }}
      >
        <span className={previewStyles.thumbnail} aria-hidden="true">
          <span className={styles.thumbnail}>
            <ScanEye size={32} />
          </span>
        </span>
        <span className={previewStyles.details}>
          <span className={previewStyles.label}>Browser preview</span>
          <span className={previewStyles.action}>{BROWSER_SAW_WORDS.show}</span>
        </span>
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={titleId}
        onClose={() => {
          request.current++;
          setBody(null);
          setMessage(null);
          trigger.current?.focus();
        }}
      >
        <header className={styles.header}>
          <h2 id={titleId}>{BROWSER_SAW_WORDS.title}</h2>
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        {body === null ? (
          <>
            <p role="status">{message ?? "Loading browser preview…"}</p>
            {message !== null && message !== BROWSER_SAW_WORDS.nothing ? (
              <button type="button" className="secondary" onClick={() => void show()}>
                Try again
              </button>
            ) : null}
          </>
        ) : null}
        {body !== null ? (
          <>
            <p>{leadLine(body.reason, body.pressed)}</p>
            <ol>
              {stepLines(body.reason, body.steps).map((line, i) => (
                // The same step can repeat, so the position keeps keys unique.
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
                <li key={i}>{line}</li>
              ))}
            </ol>
            {url !== null ? (
              <>
                {/* A blob: URL made here: next/image would only proxy or refuse it. */}
                {/* biome-ignore lint/performance/noImgElement: see above */}
                <img className="browser-saw" src={url} alt={BROWSER_SAW_WORDS.picture} />
                <p className="muted">{BROWSER_SAW_WORDS.private}</p>
              </>
            ) : (
              <p className="muted">{BROWSER_SAW_WORDS.noPicture}</p>
            )}
          </>
        ) : null}
      </dialog>
    </section>
  );
}
