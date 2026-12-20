"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { rowPill } from "../../src/activity-feed";
import { ApplicationRow } from "../../src/application-row";
import {
  afterPutBack,
  CHIPS,
  type ChipKey,
  chipCounts,
  type LiveMark,
  listRows,
  liveLegend,
  liveMarks,
  liveRows,
  MARKS_LINE,
  QUEUE_EMPTY,
  QUEUE_FILTERED,
  QUEUE_INTRO,
  type QueueNotice,
  queueSections,
  waitingLine,
  withLocalChanges,
  workingCount,
  workingWords,
} from "../../src/applications";
import { apiFetch } from "../../src/client-fetch";
import { JobGrade } from "../../src/job-grade";
import { jobPage } from "../../src/jobs";
import { watchMotion } from "../../src/motion-visibility";
import { opensPeek } from "../../src/peek";
import type { ApplicationView } from "../../src/pipeline";
import { inQueue, mayStar } from "../../src/queue-actions";
import { Monogram } from "../../src/ui";
import { pollWhileVisible } from "../../src/visible-refresh";
import { ASK_FIRST, askFirstHref, warmWords } from "../../src/warm-queue";
import { applicationsPoller } from "../../src/working-now-poll";
import { PeekDrawer } from "../peek-drawer";
import { PutBack, QueueActions } from "../queue-actions";
import { CommonQuestions } from "./common-questions";

// Applications (NS-366, issue 746): a Live view of what Northstar is working on now and a List of
// every application, with a switch between them. The list is asked for again every 5 seconds, so
// a mark or row moves only when the API reports it. A row or mark opens the peek drawer.
const VIEW_WORDS = { live: "Live", queue: "Queue", list: "List" } as const;
export type View = "live" | "queue" | "list";

export function ApplicationsView({
  initial,
  initialView,
  initialChip,
  pollPath,
  filtered = false,
  warm = {},
  askFirst = false,
  children,
}: {
  // The list's own path with the page's filters, so a poll never drops them (NS-207).
  pollPath: string;
  initial: ApplicationView[];
  initialView: View;
  initialChip: ChipKey;
  // The page's filters narrow the list (NS-207), so the Queue view's places aren't the real line.
  filtered?: boolean;
  // How many people Paul knows at each application's company (NS-570), by application id.
  warm?: Readonly<Record<string, number>>;
  // Whether "Ask them first" may link to the application's people (outreach drafting is on).
  askFirst?: boolean;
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
      signedOut: () => cancel(),
    });
    const cancel = pollWhileVisible(poller.tick);
    return () => {
      poller.stop();
      cancel();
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
                "whitespace-nowrap rounded-full border-0 px-4 text-sub font-medium",
                view === key ? "bg-raised text-ink" : "bg-transparent text-muted hover:text-ink",
              ].join(" ")}
            >
              {VIEW_WORDS[key]}
            </button>
          ))}
        </fieldset>
      </div>
      {view === "live" ? (
        <LiveView apps={apps} now={now} open={open} />
      ) : view === "queue" ? (
        <QueueView apps={apps} filtered={filtered} now={now} warm={warm} askFirst={askFirst} />
      ) : (
        <ListView
          apps={apps}
          now={now}
          open={open}
          chip={chip}
          setChip={setChip}
          search={search}
          setSearch={setSearch}
          filtered={filtered}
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
  filtered,
}: {
  filtered: boolean;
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
        <Search className="icon" aria-hidden="true" />
        <span className="visually-hidden">Search company or role</span>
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
      {chip === "needs" && !filtered && !search.trim() ? <CommonQuestions /> : null}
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

// One application as a row: company over role, with grade, status and timing.
function AppRow({ app, now, open }: { app: ApplicationView; now: number | null; open: Open }) {
  return (
    <Link
      href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
      className="row-link block text-ink no-underline hover:bg-hover"
      onClick={open(app.applicationId)}
    >
      <ApplicationRow app={app} now={now} />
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
  const rows = liveRows(apps);
  const legend = liveLegend(rows);
  const count = workingCount(apps);
  const waiting = waitingLine(apps);
  return (
    <section className="flex flex-col gap-6" aria-label="Live">
      <div
        ref={watchMotion}
        className="live-stage rounded-(--radius-hero) border border-hairline bg-surface p-4"
      >
        <div className="live-cluster" data-count={marks.length}>
          <div className="live-centre" aria-live="polite">
            <strong className="live-total">{count}</strong>
            <span className="visually-hidden">{workingWords(count)}</span>
            <span className="live-label">Active</span>
            {waiting ? <span className="visually-hidden">{waiting}</span> : null}
          </div>
          {marks.map((mark) => (
            <LiveOrb key={mark.application.applicationId} mark={mark} open={open} />
          ))}
        </div>
        <div className="live-summary">
          <ul className="live-key" aria-label="Application counts by status">
            {legend.map((item) => (
              <li key={item.tone}>
                <span className="live-dot-key" data-tone={item.tone} aria-hidden="true" />
                <span className="live-status">
                  {item.label}
                  {item.tone === "waiting" ? (
                    <span className="pickup-label"> for pickup</span>
                  ) : null}
                </span>
                <strong>{item.count}</strong>
              </li>
            ))}
          </ul>
          {marks.length > 0 ? <p>{MARKS_LINE}</p> : null}
        </div>
      </div>
      <section aria-labelledby="live-rows">
        <h2 id="live-rows" className="mb-2 text-sub font-semibold text-muted">
          Active and waiting applications
        </h2>
        {marks.length === 0 ? (
          <p className="muted m-0">Northstar isn't working on any application right now.</p>
        ) : (
          <ul className="row-list m-0 list-none p-0">
            {rows.map((mark) => (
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

// One round mark in the cluster: the company mark with its status and fit, floating
// gently (only for people who haven't asked for less motion). Its words are for screen readers.
function LiveOrb({ mark, open }: { mark: LiveMark; open: Open }) {
  const app = mark.application;
  const pill = rowPill(app);
  return (
    <Link
      href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
      className="live-mark no-underline"
      title={`${app.company ?? app.jobTitle ?? "Application"} · ${pill.words}`}
      data-slot={mark.slot}
      data-tone={mark.tone}
      onClick={open(app.applicationId)}
    >
      <span className="live-mark-letter" aria-hidden="true">
        <Monogram name={app.company ?? app.jobTitle ?? ""} />
      </span>
      <JobGrade compact score={app.fitScore} band={app.fitBand} />
      <span className="visually-hidden">
        {app.company ?? "Unknown company"}, {app.jobTitle ?? "Untitled job"}: {pill.words}
      </span>
    </Link>
  );
}

// The Queue view (NS-405 slice 3; Paul: "inspect those jobs … remove it from the queue, or … keep
// it"): each application not yet sent, in the order it will go, linked to its job's own page, with
// "Star it" and "Remove from queue" under it.
function QueueView({
  apps,
  filtered,
  now,
  warm,
  askFirst,
}: {
  apps: ApplicationView[];
  filtered: boolean;
  now: number | null;
  warm: Readonly<Record<string, number>>;
  askFirst: boolean;
}) {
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
      {!filtered ? <CommonQuestions hideEmpty /> : null}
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
                        <ApplicationRow
                          app={app}
                          now={now}
                          position={filtered || part.key !== "queue" ? undefined : i + 1}
                        />
                      </Link>
                      {/* Warm paths (NS-570): how many people Paul knows there, and, while drafting
                          is on, a link to the application's people to pick one. Nothing drafts or
                          sends from here. */}
                      {warm[app.applicationId] !== undefined ? (
                        <p className="muted m-0">
                          {warmWords(warm[app.applicationId] ?? 0)}
                          {askFirst ? (
                            <>
                              {" "}
                              <Link href={askFirstHref(app.applicationId)} className="link-arrow">
                                {ASK_FIRST}
                              </Link>
                            </>
                          ) : null}
                        </p>
                      ) : null}
                      {/* A stop on the job site isn't in the queue: its card is under
                          Finish it yourself, so it gets no Star or Remove here. */}
                      {inQueue(app.status) ? (
                        <QueueActions
                          applicationId={app.applicationId}
                          kept={app.kept === true}
                          canStar={mayStar(app.status)}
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
