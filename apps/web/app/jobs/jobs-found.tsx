"use client";

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../src/client-fetch";
import { JobGrade } from "../../src/job-grade";
import { OPEN_POSTING } from "../../src/job-page";
import {
  fitNote,
  JobsBody,
  type JobsView,
  jobLocation,
  jobRow,
  jobSearch,
  matchesView,
  NO_JOBS,
  NO_ROLE_JOBS,
  type ScoreBlock,
  SEE_IN_PIPELINE,
  scoreHelp,
  WATCH_COMPANIES,
  WATCH_COMPANIES_LINK,
} from "../../src/jobs";
import { type AlertScan, alertPageChanged } from "../../src/manual-scan";
import { ViewedJobs } from "../../src/nav-alerts";
import { Monogram } from "../../src/ui";
import { CompanyLink } from "./company-link";
import { DuplicateNotice } from "./duplicate-notice";
import { QueueButton } from "./queue-button";

export function JobsFound({
  initial,
  block,
  path,
}: {
  initial: JobsView;
  block: ScoreBlock;
  path: string;
}) {
  const query = new URLSearchParams(path.split("?")[1]);
  const { view, direct, role, href } = jobSearch(Object.fromEntries(query));
  const [data, setData] = useState(initial);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState(!!initial.alertsUnavailable);
  const editors = useRef(new Set<string>());
  const deferred = useRef<JobsView | null>(null);
  const retry = useRef<(() => void) | null>(null);
  const pagination = data.pagination;
  const list = pagination ? data.jobs : data.jobs.filter((job) => matchesView(job, view));
  const help = scoreHelp(list, block);
  const hasResults = list.length > 0;

  useEffect(() => {
    if (hasResults && location.hash === "#matched-jobs") {
      const heading = document.getElementById("matched-jobs");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    }
  }, [hasResults]);

  // Apply the same checks to live reads and the final server refresh. New
  // listings can push the row someone is editing past the page boundary.
  const updatePage = useCallback((next: JobsView) => {
    if (next.alertsUnavailable) {
      setError(true);
      return;
    }
    setError(false);
    for (const id of editors.current) {
      if (
        !next.jobs.some((job) => job.alert?.postingId === id && !job.id && !job.alert.capturedDraft)
      ) {
        deferred.current = next;
        return;
      }
    }
    deferred.current = null;
    setData(next);
  }, []);

  function editLink(id: string, open: boolean) {
    if (open) editors.current.add(id);
    else {
      editors.current.delete(id);
      if (deferred.current) updatePage(deferred.current);
    }
  }

  useEffect(() => {
    updatePage(initial);
    if (view !== "recent" || direct) return;
    let current = true;
    let pending = false;
    let again = false;
    let previous: AlertScan | undefined;
    // Poll only the visible page on progress. Leave current rows interactive,
    // and collapse any number of changes during a slow read into one follow-up.
    async function load() {
      if (pending) {
        again = true;
        return;
      }
      pending = true;
      do {
        again = false;
        try {
          const res = await apiFetch(`/api${path}`, { cache: "no-store" });
          if (!res.ok) throw new Error("ReadFailed");
          const result = JobsBody.parse(await res.json());
          if (current) updatePage(result);
        } catch {
          if (current) setError(true);
        }
      } while (current && again);
      pending = false;
    }
    function progress(event: Event) {
      const next = (event as CustomEvent<AlertScan | null>).detail ?? undefined;
      setScanning(next?.state === "running");
      if (
        next &&
        alertPageChanged(previous, next) &&
        (previous ||
          next.state !== "running" ||
          next.listings === undefined ||
          next.listings !== initial.linkedin?.unique)
      )
        void load();
      previous = next;
    }
    retry.current = load;
    window.addEventListener("ns:linkedin-progress", progress);
    return () => {
      current = false;
      retry.current = null;
      window.removeEventListener("ns:linkedin-progress", progress);
    };
  }, [path, initial, view, direct, updatePage]);

  return (
    <>
      <ViewedJobs ids={list.flatMap((job) => (job.id ? [job.id] : []))} />
      {error && (
        <p role="alert">
          Couldn’t refresh jobs.{" "}
          <button type="button" onClick={() => retry.current?.()}>
            Try again
          </button>
        </p>
      )}
      {hasResults ? (
        <>
          {help ? (
            <p>
              <a href={help.href}>{help.text}</a>
            </p>
          ) : null}

          <section className="card job-panel" aria-labelledby="matched-jobs">
            <header className="job-list-header">
              <h2 id="matched-jobs" className="scroll-mt-24" tabIndex={-1}>
                Jobs found for you
              </h2>
              {pagination && (
                <span>
                  {pagination.total} {pagination.total === 1 ? "job" : "jobs"}
                </span>
              )}
            </header>
            <JobPages pagination={pagination} href={href} />
            <ul className="job-list">
              {list.map((job) => {
                const j = jobRow(job, block);
                const note = fitNote(job.fit, job.why);
                return (
                  <li key={job.id ?? job.alert?.postingId ?? j.key} className="job-list-item">
                    <Monogram name={job.company ?? job.title ?? ""} />
                    <div className="job-list-body">
                      <div className="job-list-top">
                        <div className="job-list-heading">
                          {job.company && <span className="employer">{job.company}</span>}
                          {/* The title opens the job's own page (the job queue, slice 1); the posting
                            itself opens from there or from its own link below. */}
                          {j.page === null ? (
                            <span className="job-list-title">{j.title}</span>
                          ) : (
                            <Link href={j.page} className="job-list-title">
                              {j.title}
                            </Link>
                          )}
                          <p className="job-list-meta">
                            {[jobLocation(job), job.alert && "LinkedIn alert", j.posted]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <JobGrade score={job.fit?.score} band={job.fit?.band} words={j.fit} />
                      </div>
                      {note && (
                        <p className="job-fit-note" aria-hidden="true">
                          {note}
                        </p>
                      )}
                      {/* Why it matched matters once Paul is deciding, not at a glance (NS-301). */}
                      {j.why.length === 0 ? null : (
                        <details className="job-list-why">
                          <summary>
                            Why this match
                            <ChevronDown size={16} aria-hidden="true" />
                          </summary>
                          <ul className="job-why-list" aria-label="Why this score">
                            {j.why.map((line, i) => (
                              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {j.duplicate || j.sameCompany || j.notQueued ? (
                        <div className="job-list-notes">
                          <DuplicateNotice match={j.duplicate} label={j.title} />
                          {j.sameCompany === null ? null : <p className="muted">{j.sameCompany}</p>}
                          {j.notQueued === null ? null : <p className="muted">{j.notQueued}</p>}
                        </div>
                      ) : null}
                      <div className="job-list-footer">
                        {j.application !== null ? (
                          <span>
                            {j.application.words} <a href={j.application.link}>{SEE_IN_PIPELINE}</a>
                          </span>
                        ) : j.queueId !== null ? (
                          <QueueButton jobId={j.queueId} label={j.title} />
                        ) : null}
                        {job.alert && !job.id && !job.alert.capturedDraft ? (
                          <CompanyLink
                            postingId={job.alert.postingId}
                            url={j.link}
                            onEdit={editLink}
                          />
                        ) : j.link === null ? null : (
                          <a href={j.link} target="_blank" rel="noopener noreferrer">
                            {job.alert ? "Open company posting" : OPEN_POSTING}
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <JobPages pagination={pagination} href={href} />
          </section>
        </>
      ) : error ? null : scanning ? (
        <p role="status">Checking Gmail… Jobs will appear here as each alert is saved.</p>
      ) : view === "fresh" ? (
        <p>No fresh matches in this view.</p>
      ) : view === "older" ? (
        <p>No older matches in this view.</p>
      ) : view === "suggested" ? (
        <p>No other matches in this view.</p>
      ) : direct ? (
        <p>No direct-only matches yet.</p>
      ) : role !== null ? (
        <p className="muted">{NO_ROLE_JOBS}</p>
      ) : (
        <>
          <p>
            {NO_JOBS} <Link href={href({ view: "suggested" })}>See other recent matches</Link>
          </p>
          <p>
            <a className="primary" href={WATCH_COMPANIES_LINK}>
              {WATCH_COMPANIES}
            </a>
          </p>
        </>
      )}
    </>
  );
}

function JobPages({
  pagination,
  href,
}: {
  pagination: JobsView["pagination"];
  href: ReturnType<typeof jobSearch>["href"];
}) {
  if (!pagination || pagination.pages < 2) return null;
  const { page, pages } = pagination;
  const style = "inline-flex min-h-(--tap) items-center gap-1 font-semibold no-underline";
  return (
    <nav
      aria-label="Job pages"
      className="flex flex-wrap items-center justify-between gap-2 text-sub"
    >
      {page > 1 ? (
        <Link className={style} href={href({ page: page - 1 })} prefetch={false} rel="prev">
          <ChevronLeft size={16} aria-hidden="true" /> Previous
        </Link>
      ) : null}
      <span className="muted">
        Page {page} of {pages}
      </span>
      {page < pages ? (
        <Link className={style} href={href({ page: page + 1 })} prefetch={false} rel="next">
          Next <ChevronRight size={16} aria-hidden="true" />
        </Link>
      ) : null}
    </nav>
  );
}
