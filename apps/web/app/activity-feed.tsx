"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  FIRST_ROWS,
  MORE_ROWS,
  rowDetail,
  rowPill,
  SEGMENTS,
  type SegmentKey,
  segmentCounts,
  segmentRows,
  showMoreLabel,
} from "../src/activity-feed";
import { waitedFor } from "../src/approvals";
import { Unreadable } from "../src/cant-reach";
import { apiFetch } from "../src/client-fetch";
import { opensPeek } from "../src/peek";
import type { ApplicationView } from "../src/pipeline";
import { Segmented } from "../src/segmented";
import { ListRow, Monogram, StatusPill } from "../src/ui";
import { applicationsPoller } from "../src/working-now-poll";
import { PeekDrawer } from "./peek-drawer";

// Activity's feed (NS-366, issue 746): Sent · In queue · Needs you, each with its count, then one
// row per application in the chosen group, with its status pill above the time, and "Show more".
// The list is asked for again every 5 seconds through the same poll as "Working on now", so a
// move (in queue → sending → sent, or needs you) shows only once the API reports it.
const POLL_MS = 5_000;

// `initial` is null when the page couldn't read the list: the feed says so until a poll reads it,
// and never shows a count it doesn't know.
export function ActivityFeed({ initial }: { initial: ApplicationView[] | null }) {
  const [apps, setApps] = useState(initial);
  const [segment, setSegment] = useState<SegmentKey>(() => firstSegment(initial));
  const [shown, setShown] = useState(FIRST_ROWS);
  // The application open in the peek drawer, if any.
  const [peek, setPeek] = useState<string | null>(null);
  // Time words are worked out in the browser only, so they never differ from the server's render.
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const poller = applicationsPoller({
      fetch: (path) => apiFetch(path, { cache: "no-store" }),
      hidden: () => document.hidden,
      show: (items) => {
        setApps(items);
        setNow(Date.now());
      },
      signedOut: () => clearInterval(timer),
    });
    const timer = setInterval(() => void poller.tick(), POLL_MS);
    return () => {
      poller.stop();
      clearInterval(timer);
    };
  }, []);

  const counts = apps ? segmentCounts(apps) : null;
  const rows = apps ? segmentRows(apps, segment) : [];
  const more = showMoreLabel(rows.length, shown);
  return (
    <div className="activity-feed-body flex flex-col gap-4">
      <Segmented
        label="Show applications"
        segments={SEGMENTS.map((s) => ({
          key: s.key,
          label: s.label,
          count: counts ? counts[s.key] : null,
          tone: s.key === "needs" ? ("needs" as const) : undefined,
        }))}
        value={segment}
        onChange={(key) => {
          setSegment(key);
          setShown(FIRST_ROWS);
        }}
      />
      {apps === null ? (
        <Unreadable what="Your applications" note="It fills in once it can." />
      ) : rows.length === 0 ? (
        <p className="muted m-0">{EMPTY[segment]}</p>
      ) : (
        <ul className="row-list m-0 list-none p-0">
          {rows.slice(0, shown).map((app) => {
            const pill = rowPill(app);
            const detail = rowDetail(app);
            return (
              <li key={app.applicationId}>
                <Link
                  href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
                  className="row-link block text-ink no-underline hover:bg-hover"
                  onClick={(event) => {
                    if (opensPeek(event)) setPeek(app.applicationId);
                  }}
                >
                  <ListRow
                    lead={<Monogram name={app.company ?? app.jobTitle ?? ""} />}
                    title={app.company ?? "Unknown company"}
                    subtitle={
                      detail ? (
                        <>
                          {app.jobTitle ?? "Untitled job"}
                          <span className="block text-meta text-needs">{detail}</span>
                        </>
                      ) : (
                        (app.jobTitle ?? "Untitled job")
                      )
                    }
                    trailing={
                      <>
                        <StatusPill tone={pill.tone}>{pill.words}</StatusPill>
                        {now === null ? null : <span>{agoWords(app.updatedAt, now)}</span>}
                      </>
                    }
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {more ? (
        <button
          type="button"
          className="w-full rounded-full border border-hairline bg-track text-sub font-medium text-ink hover:bg-hover"
          onClick={() => setShown((n) => n + MORE_ROWS)}
        >
          {more}
        </button>
      ) : null}
      <PeekDrawer applicationId={peek} onClose={() => setPeek(null)} />
    </div>
  );
}

// What an empty group says: plain, and never a guilt line (UX-045).
const EMPTY: Record<SegmentKey, string> = {
  sent: "Nothing sent yet. Sent applications show up here.",
  queue: "Nothing in the queue right now.",
  needs: "Nothing needs you right now.",
};

// Open on what needs Paul when anything does, else on what was sent.
function firstSegment(apps: ApplicationView[] | null): SegmentKey {
  if (apps && segmentCounts(apps).needs > 0) return "needs";
  return "sent";
}

// "2 hours ago", or "Just now".
function agoWords(at: string, now: number): string {
  const waited = waitedFor(at, now);
  return waited === "just now" ? "Just now" : `${waited} ago`;
}
