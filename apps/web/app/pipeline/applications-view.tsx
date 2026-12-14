"use client";

import { Search } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { rowDetail, rowPill } from "../../src/activity-feed";
import {
  afterPutBack,
  CHIPS,
  type ChipKey,
  chipCounts,
  LIVE_LEGEND,
  type LiveMark,
  listRows,
  liveMarks,
  MARKS_LINE,
  QUEUE_EMPTY,
  QUEUE_FILTERED,
  QUEUE_INTRO,
  type QueueNotice,
  queueSections,
  STARRED_WORD,
  waitingLine,
  withLocalChanges,
  workingCount,
  workingWords,
} from "../../src/applications";
import { waitedFor } from "../../src/approvals";
import { apiFetch } from "../../src/client-fetch";
import { jobPage } from "../../src/jobs";
import { opensPeek } from "../../src/peek";
import type { ApplicationView } from "../../src/pipeline";
import { inQueue, mayStar } from "../../src/queue-actions";
import { ListRow, Monogram, StatusPill } from "../../src/ui";
import { applicationsPoller } from "../../src/working-now-poll";
import { PeekDrawer } from "../peek-drawer";
import { PutBack, QueueActions } from "../queue-actions";

// Applications (NS-366, issue 746): a Live view of what Northstar is working on now and a List of
// every application, with a switch between them. The list is asked for again every 5 seconds, so
// a mark or row moves only when the API reports it. A row or mark opens the peek drawer.
const POLL_MS = 5_000;
const VIEW_WORDS = { live: "Live", queue: "Queue", list: "List" } as const;
export type View = "live" | "queue" | "list";

export function ApplicationsView({
  initial,
  initialView,
  initialChip,
  pollPath,
  filtered = false,
  children,
}: {
  // The list's own path with the page's filters, so a poll never drops them (NS-207).
  pollPath: string;
  initial: ApplicationView[];
  initialView: View;
  initialChip: ChipKey;
  // The page's filters narrow the list (NS-207), so the Queue view's places aren't the real line.
  filtered?: boolean;
  // The page's review link and View options, drawn under the view.
  children?: React.ReactNode;
}) {
  const [apps, setApps] = useState(initial);
  const [view, setView] = useState<View>(initialView);
  const [chip, setChip] = useState<ChipKey>(initialChip);
  const [search, setSearch] = useState("");
  const [peek, setPeek] = useState<string | null>(null);
  // Time words are worked out in the browser only.
  const [now, setNow] = useState<number | null>(null);
  const viewPillId = useId();

  useEffect(() => {
    setNow(Date.now());
    const poller = applicationsPoller({
      fetch: (path) => apiFetch(path, { cache: "no-store" }),
      path: pollPath,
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
  }, [pollPath]);

  const open = (id: string) => (event: React.MouseEvent) => {
    if (opensPeek(event)) setPeek(id);
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0">Applications</h1>
        {/* The title row wraps, so the view switch never runs past a phone's edge (NS-431). */}
        <fieldset className="segmented m-0 flex min-w-0 max-w-full gap-1 rounded-full border border-hairline bg-track p-1">
          <legend className="visually-hidden">Show</legend>
          {(["live", "queue", "list"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={[
                "segment whitespace-nowrap rounded-full border-0 px-4 text-sub font-medium",
                view === key ? "text-ink" : "bg-transparent text-muted hover:text-ink",
              ].join(" ")}
            >
              {view === key ? (
                <motion.span
                  layoutId={viewPillId}
                  aria-hidden="true"
                  className="segment-pill"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                />
              ) : null}
              {VIEW_WORDS[key]}
            </button>
          ))}
        </fieldset>
      </div>
      {view === "live" ? (
        <LiveView apps={apps} now={now} open={open} />
      ) : view === "queue" ? (
        <QueueView apps={apps} filtered={filtered} />
      ) : (
        <ListView
          apps={apps}
          now={now}
          open={open}
          chip={chip}
          setChip={setChip}
          search={search}
          setSearch={setSearch}
        />
      )}
      {/* The review link and View options, under the list (nothing between title and view). */}
      <div className="mt-8">{children}</div>
      <PeekDrawer applicationId={peek} onClose={() => setPeek(null)} />
    </>
  );
}

type Open = (id: string) => (event: React.MouseEvent) => void;

function ListView({
  apps,
  now,
  open,
  chip,
  setChip,
  search,
  setSearch,
}: {
  apps: ApplicationView[];
  now: number | null;
  open: Open;
  chip: ChipKey;
  setChip: (key: ChipKey) => void;
  search: string;
  setSearch: (text: string) => void;
}) {
  const counts = chipCounts(apps);
  const rows = listRows(apps, chip, search);
  return (
    <section className="flex flex-col gap-4" aria-label="Every application">
      <label className="register-search">
        <span className="visually-hidden">Search company or role</span>
        <Search className="icon" aria-hidden="true" strokeWidth={1.8} />
        <input
          type="search"
          placeholder="Search company or role"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <fieldset className="chips m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className="visually-hidden">Status</legend>
        {CHIPS.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={chip === c.key}
            onClick={() => setChip(c.key)}
            className={[
              "whitespace-nowrap rounded-full border border-hairline px-3 text-sub font-medium",
              chip === c.key ? "bg-raised text-ink" : "bg-track text-muted hover:text-ink",
            ].join(" ")}
          >
            {c.label}{" "}
            <span className={c.key === "needs" ? "text-needs" : undefined}>{counts[c.key]}</span>
          </button>
        ))}
      </fieldset>
      <p className="visually-hidden" role="status">
        {rows.length === 1 ? "1 application shown" : `${rows.length} applications shown`}
      </p>
      {rows.length === 0 ? (
        <p className="muted m-0">
          {search.trim() ? "No applications match that search." : "None here right now."}
        </p>
      ) : (
        <ul className="row-list m-0 list-none p-0">
          {rows.map((app) => (
            <li key={app.applicationId}>
              <AppRow app={app} now={now} open={open} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// One application as a row: company over role, its status pill over the time.
function AppRow({ app, now, open }: { app: ApplicationView; now: number | null; open: Open }) {
  const pill = rowPill(app);
  const detail = rowDetail(app);
  return (
    <Link
      href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
      className="row-link block text-ink no-underline hover:bg-hover"
      onClick={open(app.applicationId)}
    >
      <ListRow
        lead={<Monogram name={app.company ?? app.jobTitle ?? ""} />}
        title={app.company ?? "Unknown company"}
        subtitle={
          detail ? (
            <>
              {app.jobTitle ?? "Untitled job"}
              <span
                className={
                  app.status === "withdrawn"
                    ? "block text-meta text-muted"
                    : "block text-meta text-needs"
                }
              >
                {detail}
              </span>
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
  );
}

function LiveView({
  apps,
  now,
  open,
}: {
  apps: ApplicationView[];
  now: number | null;
  open: Open;
}) {
  const marks = liveMarks(apps);
  const count = workingCount(apps);
  const waiting = waitingLine(apps);
  return (
    <section className="flex flex-col gap-6" aria-label="Live">
      <div className="live-stage rounded-(--radius-hero) border border-hairline bg-surface p-6">
        <div
          className="live-cluster"
          data-count={marks.length}
          data-working={count > 0 ? "true" : "false"}
        >
          <div className="live-sweep" aria-hidden="true" />
          <div className="live-centre" aria-live="polite">
            <span className="live-centre-kicker text-meta font-semibold">Working on now</span>
            <strong className="live-centre-count font-semibold">{count}</strong>
            <span className="live-centre-words text-meta">{workingWords(count)}</span>
            {waiting ? <span className="text-meta text-needs">{waiting}</span> : null}
          </div>
          {marks.map((mark) => (
            <LiveOrb key={mark.application.applicationId} mark={mark} open={open} />
          ))}
        </div>
        {marks.length > 0 ? (
          <p className="m-0 mt-4 text-center text-meta text-muted">{MARKS_LINE}</p>
        ) : null}
        <ul className="m-0 mt-4 flex list-none flex-wrap justify-center gap-4 p-0 text-meta text-muted">
          {LIVE_LEGEND.map((item) => (
            <li key={item.tone} className="flex items-center gap-2">
              <span
                className="live-dot-key size-2 rounded-full"
                data-tone={item.tone}
                aria-hidden="true"
              />
              {item.label}
            </li>
          ))}
        </ul>
      </div>
      <section aria-labelledby="live-rows">
        <h2 id="live-rows" className="mb-2 text-sub font-semibold text-muted">
          Being worked on, or waiting for you
        </h2>
        {marks.length === 0 ? (
          <p className="muted m-0">Northstar isn't working on any application right now.</p>
        ) : (
          <ul className="row-list m-0 list-none p-0">
            {marks.map((mark) => (
              <li key={mark.application.applicationId}>
                <AppRow app={mark.application} now={now} open={open} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}

// One round mark in the cluster: the company's first letter with a dot of its color, floating
// gently (only for people who haven't asked for less motion). Its words are for screen readers.
function LiveOrb({ mark, open }: { mark: LiveMark; open: Open }) {
  const app = mark.application;
  const pill = rowPill(app);
  return (
    <Link
      href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
      className="live-mark no-underline"
      data-slot={mark.slot}
      data-size={mark.size}
      data-tone={mark.tone}
      onClick={open(app.applicationId)}
    >
      <span className="live-mark-letter" aria-hidden="true">
        <Monogram name={app.company ?? app.jobTitle ?? ""} />
      </span>
      <span className="visually-hidden">
        {app.company ?? "Unknown company"}, {app.jobTitle ?? "Untitled job"}: {pill.words}
      </span>
    </Link>
  );
}

// "2 hours ago", or "Just now".
function agoWords(at: string, now: number): string {
  const waited = waitedFor(at, now);
  return waited === "just now" ? "Just now" : `${waited} ago`;
}

// The Queue view (NS-405 slice 3; Paul: "inspect those jobs … remove it from the queue, or … keep
// it"): each application not yet sent, in the order it will go, linked to its job's own page, with
// "Star it" and "Remove from queue" under it.
function QueueView({ apps, filtered }: { apps: ApplicationView[]; filtered: boolean }) {
  // What the last action said (NS-431): a removal's words with its "Put it back", or Put it back's
  // own answer in their place, so the two never stand together.
  const [notice, setNotice] = useState<QueueNotice>(null);
  // Rows removed here leave the list at once, and stars show at once, without waiting for the next
  // read (NS-431, `withLocalChanges`). A new read from the server takes over.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [stars, setStars] = useState<Readonly<Record<string, boolean>>>({});
  useEffect(() => {
    // Reset whenever a new list arrives from the server: it already holds what the actions did.
    void apps;
    setGone(new Set());
    setStars({});
  }, [apps]);
  const shown = withLocalChanges(apps, gone, stars);
  const sections = queueSections(shown);
  const empty = sections.every((part) => part.rows.length === 0);
  return (
    <section className="flex flex-col gap-4" aria-label="Your queue">
      <p className="muted m-0">{filtered ? QUEUE_FILTERED : QUEUE_INTRO}</p>
      {notice === null ? null : notice.kind === "back" ? (
        <p role="status" className="muted m-0">
          {notice.words}
        </p>
      ) : (
        <div key={notice.applicationId}>
          <p role="status" className="muted m-0">
            {notice.words}
          </p>
          <PutBack
            applicationId={notice.applicationId}
            onDone={(words) => {
              // From the latest state, so a read that landed meanwhile isn't undone (review).
              setGone((was) => afterPutBack(was, notice, words).gone);
              setNotice(afterPutBack(new Set(), notice, words).notice);
            }}
          />
        </div>
      )}
      {empty ? (
        <p className="muted m-0">{QUEUE_EMPTY}</p>
      ) : (
        sections.map((part) =>
          part.rows.length === 0 ? null : (
            <section key={part.key} aria-labelledby={`queue-${part.key}`}>
              {/* Each heading's count is its chip's bucket (NS-431). */}
              <h2 id={`queue-${part.key}`} className="mb-2 text-sub font-semibold text-muted">
                {part.label} ({part.rows.length})
              </h2>
              <ol className="row-list m-0 list-none p-0">
                {part.rows.map((app, i) => {
                  const pill = rowPill(app);
                  const detail = rowDetail(app);
                  return (
                    <li key={app.applicationId} className="queue-row">
                      <Link
                        href={
                          app.jobId === undefined
                            ? `/pipeline/${encodeURIComponent(app.applicationId)}`
                            : jobPage(app.jobId)
                        }
                        className="row-link block text-ink no-underline hover:bg-hover"
                      >
                        <ListRow
                          lead={<Monogram name={app.company ?? app.jobTitle ?? ""} />}
                          // Only In queue is a line Northstar works down, and a filtered list's
                          // places aren't the real line, so neither shows a place then.
                          title={`${filtered || part.key !== "queue" ? "" : `${i + 1}. `}${app.company ?? "Unknown company"}`}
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
                              {app.kept === true && mayStar(app.status) ? (
                                <StatusPill tone="queue">{STARRED_WORD}</StatusPill>
                              ) : null}
                              <StatusPill tone={pill.tone}>{pill.words}</StatusPill>
                            </>
                          }
                        />
                      </Link>
                      {/* A stop on the job site isn't in the queue: its card is under
                          Finish it yourself, so it gets no Star or Remove here. */}
                      {inQueue(app.status) ? (
                        <QueueActions
                          applicationId={app.applicationId}
                          kept={app.kept === true}
                          canStar={mayStar(app.status)}
                          // The row's pill already says it is starred.
                          showKept={false}
                          onKept={(kept, applicationId) =>
                            setStars((was) => ({ ...was, [applicationId]: kept }))
                          }
                          onRemoved={(words, applicationId) => {
                            setGone((was) => new Set([...was, applicationId]));
                            setNotice({ kind: "removed", words, applicationId });
                          }}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          ),
        )
      )}
    </section>
  );
}
