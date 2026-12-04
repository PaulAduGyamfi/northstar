"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Unreadable } from "../src/cant-reach";
import { apiFetch } from "../src/client-fetch";
import { initialOf, journeyPlace } from "../src/dashboard";
import { type ApplicationView, cardTitle } from "../src/pipeline";
import { NOTHING_WORKING, type WorkingItem, workingNow } from "../src/progress";
import { workingNowPoller } from "../src/working-now-poll";

// "Working on now" on Today (NS-318 slice 2b): the applications Northstar is moving right now,
// asked for again every 5 seconds (GET /applications) through workingNowPoller's rules.
const POLL_MS = 5_000;

export const firstItems = (initial: ApplicationView[] | null): WorkingItem[] | null =>
  initial === null ? null : workingNow(initial.map((a) => ({ ...a, title: cardTitle(a) })));

// `initial` is null when the page couldn't read the list: it says so until a tick reads it, so
// "not working on anything" is never said without knowing, and the can't-read line goes away once
// the list is in.
export function WorkingNow({ initial }: { initial: ApplicationView[] | null }) {
  const [shown, setShown] = useState(() => firstItems(initial));

  useEffect(() => {
    const poller = workingNowPoller({
      fetch: (path) => apiFetch(path, { cache: "no-store" }),
      hidden: () => document.hidden,
      show: setShown,
      signedOut: () => clearInterval(timer),
    });
    const timer = setInterval(() => void poller.tick(), POLL_MS);
    return () => {
      poller.stop();
      clearInterval(timer);
    };
  }, []);

  return <WorkingList shown={shown} />;
}

// The card's body for what is known now (rendered on the server first, then in the browser).
export function WorkingList({ shown }: { shown: WorkingItem[] | null }) {
  if (shown === null)
    return <Unreadable what="Your applications" note="It fills in once it can." />;
  if (shown.length === 0) return <p className="muted">{NOTHING_WORKING}</p>;
  return (
    <ul className="work-rows">
      {shown.map((w) => {
        // How far along its journey it is, as a bar (NS-340); the label says the same in words.
        const place = journeyPlace(w.label);
        return (
          <li key={w.applicationId} className="work-row">
            <span className="avatar" aria-hidden="true">
              {initialOf(w.title)}
            </span>
            <span className="work-main">
              <Link href={`/pipeline/${w.applicationId}`} className="work-title">
                {w.title}
              </Link>
              {place === null ? null : (
                <span className="journey-bar" data-place={place} aria-hidden="true">
                  <span className="journey-fill" />
                </span>
              )}
            </span>
            <span className="badge progress-now" data-tone="info">
              {w.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
