"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Unreadable } from "../../../src/cant-reach";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { safeHref } from "../../../src/handoffs";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  CONTACT_HREF,
  LOOKED_LABEL,
  lastLine,
  NEED_NAME,
  recordWords,
  SELF_SEARCH_INTRO,
  SELF_SEARCH_TITLE,
  type SearchView,
  type SelfSearch,
} from "../../../src/self-search";
import styles from "./footprint.module.css";

// "Search yourself" (NS-561, VIS-005): links that open a search for the candidate's name in a new
// tab (their own click, their own browser; Northstar reads nothing back), when they last looked,
// and "I looked", which only records the day. No `.primary`.
export function SelfSearchCard({
  view,
  status,
}: {
  view: SearchView;
  // null when the reminder couldn't be read: the links still show, without the last-looked line.
  status: SelfSearch | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function looked() {
    setBusy(true);
    setNote(null);
    try {
      const res = await apiFetch("/api/profile/self-search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      setNote(recordWords(res.status));
      if (res.ok) router.refresh();
    } catch (error) {
      setNote(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="self-search-title">
      <h2 id="self-search-title">{SELF_SEARCH_TITLE}</h2>
      <p className="muted">{SELF_SEARCH_INTRO}</p>
      {status === null ? null : <p>{lastLine(status.lastCheckedAt, status.due)}</p>}
      {view.kind === "unreadable" ? (
        <Unreadable what="Your name" />
      ) : view.kind === "no_name" ? (
        <p>
          {NEED_NAME} <a href={CONTACT_HREF}>Contact details</a>
        </p>
      ) : (
        <>
          <ul className={styles.searchLinks}>
            {view.links.flatMap((l) => {
              const href = safeHref(l.href);
              return href === null
                ? []
                : [
                    <li key={l.label}>
                      <a href={href} target="_blank" rel="noopener noreferrer">
                        {l.label}
                      </a>
                    </li>,
                  ];
            })}
          </ul>
          <button type="button" className="secondary" disabled={busy} onClick={() => void looked()}>
            {LOOKED_LABEL}
          </button>
          <p className="muted" role="status" aria-live="polite">
            {note ?? ""}
          </p>
        </>
      )}
    </section>
  );
}
