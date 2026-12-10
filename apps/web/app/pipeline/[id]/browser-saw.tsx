"use client";

import { useEffect, useState } from "react";
import {
  BROWSER_SAW_WORDS,
  BrowserSawBody,
  leadLine,
  pngBytes,
  stepLines,
} from "../../../src/browser-saw";
import { apiFetch, isTimeout } from "../../../src/client-fetch";
import { BROWSER_SAW_ID } from "../../../src/handoffs";

// "What the browser saw" (NS-358): fetched only when Paul asks. The picture is shown from a blob:
// URL kept in this component only and revoked when it is hidden or the page goes; never a data:
// URL, storage or the page's URL. It may show what was typed into the form, so it stays here.
export function BrowserSaw({ applicationId }: { applicationId: string }) {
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
    setMessage(null);
    try {
      const res = await apiFetch(
        `/api/applications/diagnostic?id=${encodeURIComponent(applicationId)}`,
      );
      if (res.status === 404) {
        setMessage(BROWSER_SAW_WORDS.nothing);
        return;
      }
      const parsed = res.ok ? BrowserSawBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setMessage(BROWSER_SAW_WORDS.unreadable);
        return;
      }
      setBody(parsed.data);
    } catch (e) {
      setMessage(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }

  return (
    <section className="sent" id={BROWSER_SAW_ID}>
      <h2>{BROWSER_SAW_WORDS.title}</h2>
      <div className="preview-actions">
        {body === null ? (
          <button type="button" className="secondary" onClick={show}>
            {BROWSER_SAW_WORDS.show}
          </button>
        ) : (
          <button type="button" className="secondary" onClick={() => setBody(null)}>
            {BROWSER_SAW_WORDS.hide}
          </button>
        )}
      </div>
      {message !== null ? <p className="muted">{message}</p> : null}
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
    </section>
  );
}
