"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  type FootprintRow,
  SET_ONCE_BADGE,
  SET_ONCE_HINT,
  SITE_WORDS,
  STATUS_CHOICES,
  STATUS_TONE,
  STATUS_WORDS,
  STATUSES,
  type Status,
  saveWords,
} from "../../../src/footprint";
import { safeHref } from "../../../src/handoffs";
import { REACH_FAILED } from "../../../src/plain-words";
import { StatusPill } from "../../../src/ui";
import styles from "./footprint.module.css";

// One site on the checklist (NS-555): its name, why it matters, its status in words, its link
// (opened in a new tab only when it is https) and a small form to change them. Saves go only
// through the API's session endpoint, which checks the link again. No `.primary`: a form drawn
// once per site never takes the page's one main button.
export function SiteRow({ row }: { row: FootprintRow }) {
  const router = useRouter();
  const words = SITE_WORDS[row.site];
  const [status, setStatus] = useState<Status>(row.status);
  const [link, setLink] = useState(row.link ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (words === undefined) return null;
  const href = row.link === null ? null : safeHref(row.link);
  const id = `footprint-${row.site}`;

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/profile/footprint", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          site: row.site,
          status,
          link: status === "missing" ? null : link.trim(),
        }),
      });
      const body: unknown = await res.json().catch(() => ({}));
      setMessage(saveWords(res.status, body));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-name`}>
      <div className={styles.head}>
        <h2 id={`${id}-name`}>{words.name}</h2>
        <StatusPill tone={STATUS_TONE[row.status]}>{STATUS_WORDS[row.status]}</StatusPill>
        {row.setAndForget ? <span className="badge">{SET_ONCE_BADGE}</span> : null}
      </div>
      <p className="muted">
        {words.why}
        {row.setAndForget ? ` ${SET_ONCE_HINT}` : null}
      </p>
      {href === null ? null : (
        <p className={styles.link}>
          <a href={href} target="_blank" rel="noopener noreferrer">
            Open your {words.name} profile
          </a>
        </p>
      )}
      <details className="fold">
        <summary>Change this</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor={`${id}-status`}>Do you have a profile here?</label>
          <select
            id={`${id}-status`}
            className="field"
            value={status}
            onChange={(e) => setStatus(e.target.value as Status)}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_CHOICES[s]}
              </option>
            ))}
          </select>
          {status === "missing" ? null : (
            <>
              <label htmlFor={`${id}-link`}>Link to your profile</label>
              <input
                id={`${id}-link`}
                className="field"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder={words.example}
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </>
          )}
          <button type="submit" className="secondary" disabled={busy}>
            Save
          </button>
          <p role="status" aria-live="polite">
            {message}
          </p>
        </form>
      </details>
    </section>
  );
}
