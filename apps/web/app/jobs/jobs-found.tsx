"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Unreadable } from "../../src/cant-reach";
import { apiFetch } from "../../src/client-fetch";
import {
  ADDED_HEADING,
  JobsBody,
  type JobsView,
  jobRow,
  jobSearch,
  matchesView,
  NO_JOBS,
  NO_ROLE_JOBS,
  type ScoreBlock,
  scoreHelp,
  WATCH_COMPANIES,
  WATCH_COMPANIES_LINK,
} from "../../src/jobs";
import { type AlertScan, alertPageChanged } from "../../src/manual-scan";
import { ViewedJobs } from "../../src/nav-alerts";
import { JobListItem } from "./job-list-item";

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
  const [checkingDetails, setCheckingDetails] = useState(false);
  const [error, setError] = useState(!!initial.alertsUnavailable);
  const retry = useRef<(() => void) | null>(null);
  const serverPage = useRef(initial);
  // Also hide unresolved alerts when refreshing against an older API.
  const jobs = data.jobs.filter((job) => {
    if (!job.alert) return true;
    const link = jobRow(job).link;
    return link !== null && !/(^|\.)(linkedin\.com|lnkd\.in)\.?$/i.test(new URL(link).hostname);
  });
  const pagination = data.pagination
    ? {
        ...data.pagination,
        total: Math.max(0, data.pagination.total - (data.jobs.length - jobs.length)),
      }
    : undefined;
  const list = pagination ? jobs : jobs.filter((job) => matchesView(job, view));
  const help = scoreHelp(list, block);
  const hasResults = list.length > 0;

  useEffect(() => {
    if (hasResults && location.hash === "#matched-jobs") {
      const heading = document.getElementById("matched-jobs");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    }
  }, [hasResults]);

  // A partial refresh must not erase previously visible jobs.
  const updatePage = useCallback((next: JobsView) => {
    if (next.alertsUnavailable) {
      setError(true);
      return;
    }
    setError(next.added === null && Array.isArray(serverPage.current.added));
    setData((shown) =>
      next.added === null && shown.added ? { ...next, added: shown.added } : next,
    );
  }, []);

  useEffect(() => {
    serverPage.current = initial;
    updatePage(initial);
  }, [initial, updatePage]);

  useEffect(() => {
    const mixed = view === "recent" && !direct;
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
        const page = serverPage.current;
        try {
          const res = await apiFetch(`/api${path}`, { cache: "no-store" });
          if (!res.ok) throw new Error("ReadFailed");
          const result = JobsBody.parse(await res.json());
          if (current && page === serverPage.current) updatePage(result);
        } catch {
          if (current && page === serverPage.current) setError(true);
        }
      } while (current && again && !document.hidden);
      pending = false;
    }
    function progress(event: Event) {
      const next = (event as CustomEvent<AlertScan | null>).detail ?? undefined;
      const checking =
        next?.links?.state === "checking" || next?.links?.recovery?.state === "running";
      setCheckingDetails(mixed && checking);
      setScanning(mixed && (next?.state === "running" || checking));
      // Saved jobs appear on every tab. Only refresh the other views when
      // the scan actually found a destination or filled in a posting.
      const changed =
        next?.links &&
        ((next.links.enriched ?? 0) > (previous?.links?.enriched ?? 0) ||
          next.links.found > (previous?.links?.found ?? 0));
      if (
        (mixed && previous?.links?.checked !== next?.links?.checked) ||
        changed ||
        (mixed &&
          next &&
          alertPageChanged(previous, next) &&
          (previous ||
            next.state !== "running" ||
            next.listings === undefined ||
            next.listings !== serverPage.current.linkedin?.unique))
      )
        void load();
      previous = next;
    }
    // A user can save a posting in a different tab without starting a scan.
    // Pick it up on return using the same in-flight guard and stable rows.
    function onReturn() {
      if (!document.hidden) void load();
    }
    retry.current = load;
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("ns:linkedin-progress", progress);
    return () => {
      current = false;
      retry.current = null;
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("ns:linkedin-progress", progress);
    };
  }, [path, view, direct, updatePage]);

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
      {view === "recent" && !direct && data.linkedin?.progress && (
        <AlertBreakdown summary={data.linkedin} checking={checkingDetails} />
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
              {list.map((job) => (
                <JobListItem
                  key={job.id ?? job.alert?.postingId ?? job.rank}
                  job={job}
                  block={block}
                  checkingDetails={checkingDetails}
                />
              ))}
            </ul>
            <JobPages pagination={pagination} href={href} />
          </section>
        </>
      ) : error ? null : scanning ? (
        <p role="status">
          Checking for jobs… LinkedIn jobs show up here once we find a company link.
        </p>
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
      <SavedJobs added={data.added} block={block} />
    </>
  );
}

function AlertBreakdown({
  summary,
  checking,
}: {
  summary: NonNullable<JobsView["linkedin"]>;
  checking: boolean;
}) {
  const p = summary.progress;
  if (!p) return null;
  const missing = p.unchecked + p.skipped;
  return (
    <section className="card alert-breakdown" aria-label="LinkedIn alert progress">
      <strong>LinkedIn · Last 30 days · All roles</strong>
      <p>
        {summary.messages} emails · {summary.unique} distinct postings · {summary.duplicates} repeat
        mentions
      </p>
      {p.unchecked + p.details > 0 && (
        <p role="status">
          {checking
            ? "Checking postings."
            : p.unchecked
              ? "Waiting for the Chrome extension."
              : "Check now to retry saved links."}{" "}
          {p.unchecked} awaiting a company link check · {p.details} linked but missing full details.
        </p>
      )}
      {!checking && p.unchecked > 0 && (
        <p className="muted">
          Sign in to LinkedIn in Chrome, enable the Northstar extension and choose Check now. Keep
          Northstar open.
        </p>
      )}
      {p.scoring > 0 && <p>Ready for scoring · {p.scoring} without a fit score</p>}
      {missing > 0 && (
        <details>
          <summary>LinkedIn only · {missing} without a direct company link</summary>
          <p>
            {p.skipped} checked without a usable link. Easy Apply and links that require sign-in may
            stay here. Open a posting and choose Save this job in the extension to capture it
            manually.
          </p>
          {missing > p.examples.length && <p>Showing the latest {p.examples.length}.</p>}
          <ul>
            {p.examples.map((row) => (
              <li key={row.postingId}>
                <a
                  href={`https://www.linkedin.com/jobs/view/${row.postingId}/`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {row.title} · {row.company} ↗
                </a>
                <span className="muted">
                  {" "}
                  · {row.checked ? "No company link" : "Awaiting check"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function SavedJobs({ added, block }: { added: JobsView["added"]; block: ScoreBlock }) {
  if (added === undefined || added?.length === 0) return null;
  return (
    <section className="card job-panel" aria-labelledby="added-by-you">
      <header className="job-list-header">
        <h2 id="added-by-you">{ADDED_HEADING}</h2>
        {added !== null && <span>Fit score</span>}
      </header>
      <p className="muted">
        Jobs you saved and up to 50 recent postings with missing details appear here. Check the
        source posting before filling anything in.
      </p>
      {added === null ? (
        <Unreadable what="Your saved jobs" />
      ) : (
        <ul className="job-list">
          {added.map((job) => (
            <JobListItem key={job.id} job={job} block={block} />
          ))}
        </ul>
      )}
    </section>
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
