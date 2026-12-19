"use client";

import { useState } from "react";
import {
  COPIED,
  COPY_FAILED,
  fitLines,
  KIT_INTRO,
  KIT_TITLE,
  type Kit,
  NO_LINKS,
  NOT_READY,
  PHOTO_TIP,
  THESIS_HREF,
} from "../../../src/profile-kit";
import styles from "./footprint.module.css";

// One piece of the kit: a heading, the words as plain text and a Copy button (never `.primary`).
function Piece({ title, text, extra }: { title: string; text: string; extra?: string[] }) {
  const [note, setNote] = useState<string | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNote(COPIED);
    } catch {
      setNote(COPY_FAILED);
    }
  }
  return (
    <div className={styles.piece}>
      <h3>{title}</h3>
      <p className={styles.kitText}>{text}</p>
      {(extra ?? []).map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
      <button type="button" className="secondary" onClick={() => void copy()}>
        Copy
      </button>
      <p className="muted" role="status" aria-live="polite">
        {note ?? ""}
      </p>
    </div>
  );
}

// "Your profile kit" (NS-559, VIS-003): the approved summary as a headline (with which sites it
// fits), a short and a long bio, and the links block from the checklist. Text only; nothing is
// posted anywhere.
// `links` is null while the checklist can't be read: then the kit says nothing about links.
export function ProfileKit({ kit, links }: { kit: Kit; links: string | null }) {
  return (
    <section aria-labelledby="kit-title">
      <h2 id="kit-title">{KIT_TITLE}</h2>
      <p className="muted">{KIT_INTRO}</p>
      {kit.ready ? (
        <>
          <Piece title="Headline" text={kit.headline.text} extra={fitLines(kit.headline.fits)} />
          <Piece title="Short bio" text={kit.shortBio} />
          <Piece title="Longer bio" text={kit.longBio} />
        </>
      ) : (
        <p>
          {NOT_READY[kit.reason]} <a href={THESIS_HREF}>Your one-line summary</a>
        </p>
      )}
      {links === null ? null : links === "" ? (
        <p className="muted">{NO_LINKS}</p>
      ) : (
        <Piece title="Your links" text={links} />
      )}
      <p className="muted">{PHOTO_TIP}</p>
    </section>
  );
}
