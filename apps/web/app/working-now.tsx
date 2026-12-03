"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "../src/client-fetch";
import { ApplicationsBody, type ApplicationView, cardTitle } from "../src/pipeline";
import { NOTHING_WORKING, workingNow } from "../src/progress";

// "Working on now" on Today (NS-318 slice 2b): the applications Northstar is moving right now,
// asked for again every 5 seconds (GET /applications). A failed ask keeps what's shown and tries
// again on the next tick; signed out stops asking.
const POLL_MS = 5_000;

const items = (apps: ApplicationView[]) =>
  workingNow(apps.map((a) => ({ ...a, title: cardTitle(a) })));

// `initial` is null when the page couldn't read the list: then nothing shows (the card already
// says so) until a tick reads it, so "not working on anything" is never said without knowing.
export function WorkingNow({ initial }: { initial: ApplicationView[] | null }) {
  const [shown, setShown] = useState(() => (initial === null ? null : items(initial)));

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      // Nothing to show while the tab is hidden; the next visible tick catches up.
      if (stopped || document.hidden) return;
      try {
        const res = await apiFetch("/api/applications", { cache: "no-store" });
        if (res.status === 401) {
          stopped = true;
          clearInterval(timer);
          return;
        }
        if (!res.ok || stopped) return;
        const body = ApplicationsBody.safeParse(await res.json());
        if (body.success) setShown(items(body.data.items));
      } catch {
        // The API is briefly unreachable: keep what's shown, try again next tick.
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  if (shown === null) return null;
  if (shown.length === 0) return <p className="muted">{NOTHING_WORKING}</p>;
  return (
    <ul className="switch-list">
      {shown.map((w) => (
        <li key={w.applicationId}>
          <Link href={`/pipeline/${w.applicationId}`}>{w.title}</Link>
          <span className="progress-now">{w.label}</span>
        </li>
      ))}
    </ul>
  );
}
