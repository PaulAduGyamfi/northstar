"use client";

import { ChevronDown, Mail } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  JOB_VIEWS,
  JOBS_INTRO,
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
import { createJobReader, jobPathParams, liveQuery, previewJobs } from "../../src/live-job-search";
import { type AlertScan, alertPageChanged } from "../../src/manual-scan";
import { ViewedJobs } from "../../src/nav-alerts";
import { JobControls, JobPages } from "./job-browse";
import styles from "./job-browse.module.css";
import { JobListItem } from "./job-list-item";

// Previewing a shorter list should not redraw every grade or saved job.
const ResultRow = memo(JobListItem);

export function JobsFound({
  initial,
  block,
  path,
}: {
  initial: JobsView;
  block: ScoreBlock;
  path: string;
}) {
  // The URL owns the query, including when Back restores a cached server page.
  const params = useSearchParams();
  const search = useMemo(
    () => jobSearch(Object.fromEntries(params ?? jobPathParams(path))),
    [params, path],
  );
  const active = useRef(path);
  const { view, direct, role, href, filters } = search;
  const filtered = Object.values(filters).some(Boolean);
  const [received, setReceived] = useState(() => ({
    path,
    data: initial,
    // Keep just the last unsearched page in this view for instant clearing.
    base: jobPathParams(path).has("q") ? null : initial,
  }));
  const [scanning, setScanning] = useState(false);
  const [checkingDetails, setCheckingDetails] = useState(false);
  const [error, setError] = useState<"jobs" | "saved" | null>(
    initial.alertsUnavailable ? "jobs" : initial.added === null ? "saved" : null,
  );
  const serverPage = useRef(initial);
  const { data, base } = received;
  const pending = search.path !== received.path;
  const rows = pending ? previewJobs(data.jobs, filters.q, base?.jobs) : data.jobs;
  // Counts and page links must correspond to the current query, never a partial preview.
  const page = pending
    ? !filters.q && base?.pagination?.page === 1
      ? base.pagination
      : undefined
    : data.pagination;
  // Also hide unresolved alerts when refreshing against an older API.
  const jobs = rows.filter((job) => {
    if (!job.alert) return true;
    const link = jobRow(job).link;
    return link !== null && !/(^|\.)(linkedin\.com|lnkd\.in)\.?$/i.test(new URL(link).hostname);
  });
  const pagination = page
    ? {
        ...page,
        total: Math.max(0, page.total - (rows.length - jobs.length)),
      }
    : undefined;
  const list = data.pagination ? jobs : jobs.filter((job) => matchesView(job, view));
  const help = scoreHelp(list, block);
  const hasResults = list.length > 0;
  const searching = pending && !error;
  const paging = {
    // Reserve the previous pager's space without exposing stale counts or links.
    pagination: pagination ?? (searching ? data.pagination : undefined),
    waiting: searching && !pagination,
    href,
    first: list[0]?.rank ?? 0,
    last: list.at(-1)?.rank ?? 0,
  };

  useEffect(() => {
    // An arrow key changes a native select immediately. Keep it focused
    // across the results refresh so the next key can continue through its options.
    if (location.hash === "#job-sort") {
      document.getElementById("job-sort")?.focus({ preventScroll: true });
    } else if (location.hash === "#matched-jobs") {
      const heading = document.getElementById("matched-jobs");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    } else if (location.hash.startsWith("#job-")) {
      // A streamed page can finish its initial scroll before the row arrives.
      // Only jump on entry, never on a scan or a live search refresh.
      const target = document.getElementById(location.hash.slice(1));
      if (target?.classList.contains("added-job")) {
        target.scrollIntoView({ block: "center" });
        target.querySelector<HTMLAnchorElement>("a.job-list-title")?.focus({ preventScroll: true });
      }
    }
  }, []);

  // A partial refresh must not erase previously visible jobs.
  const updatePage = useCallback((requestedPath: string, next: JobsView) => {
    if (active.current !== requestedPath) return;
    // Saved jobs now contribute to ranks and page boundaries. A partial
    // response cannot be combined with the previous page's saves.
    if (next.alertsUnavailable || next.added === null) {
      setError(next.alertsUnavailable ? "jobs" : "saved");
      return;
    }
    setError(null);
    setReceived((shown) => ({
      path: requestedPath,
      data: next,
      base: jobPathParams(requestedPath).has("q") ? shown.base : next,
    }));
  }, []);

  const reader = useMemo(() => createJobReader(updatePage, () => setError("jobs")), [updatePage]);
  function changeQuery(value: string) {
    const next = liveQuery(path, value);
    // Update useSearchParams without navigating, replacing the input or adding
    // one history item per letter. Keep the raw text and caret in the input.
    if (next.href() !== location.pathname + location.search) {
      window.history.replaceState(null, "", next.href());
    }
  }

  useEffect(() => {
    const refreshed = serverPage.current !== initial;
    const changed = active.current !== search.path;
    active.current = search.path;
    serverPage.current = initial;
    if (refreshed && search.path === path) updatePage(path, initial);
    else if (changed || search.path !== path) {
      setError(null);
      reader.search(search.path, refreshed || !filters.q);
    }
    return reader.cancel;
  }, [initial, path, search.path, filters.q, reader, updatePage]);

  useEffect(() => {
    const mixed = !direct;
    let previous: AlertScan | undefined;
    const load = () => reader.refresh(active.current);
    function progress(event: Event) {
      const next = (event as CustomEvent<AlertScan | null>).detail ?? undefined;
      const checking =
        next?.links?.state === "checking" || next?.links?.recovery?.state === "running";
      setCheckingDetails(mixed && checking);
      setScanning(mixed && (next?.state === "running" || checking));
      // Refresh employer-only results when a scan resolves a link or fills a posting.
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
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("ns:linkedin-progress", progress);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("ns:linkedin-progress", progress);
    };
  }, [direct, reader]);

  return (
    <div className={filters.q || pending ? styles.browsing : undefined}>
      {!pending && <ViewedJobs ids={list.flatMap((job) => (job.id ? [job.id] : []))} />}
      {error && (
        <p role="alert">
          {error === "saved" ? "Couldn’t load saved jobs." : "Couldn’t refresh jobs."}{" "}
          <button type="button" onClick={() => void reader.refresh(active.current)}>
            Try again
          </button>
        </p>
      )}
      {view === "recent" && !direct && data.linkedin?.progress && (
        <AlertBreakdown summary={data.linkedin} checking={checkingDetails} />
      )}
      <section className={`card job-panel ${styles.results}`} aria-labelledby="matched-jobs">
        <header className={styles.heading}>
          <h2 id="matched-jobs" tabIndex={-1}>
            Browse jobs
          </h2>
          <nav aria-label="Job matches" className={styles.tabs}>
            {JOB_VIEWS.map(([key, label]) => (
              <Link
                key={key}
                href={`${href({ view: key })}#matched-jobs`}
                aria-current={key === view ? "page" : undefined}
                prefetch={false}
              >
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <p className={styles.caption}>
          {view === "recent" && !direct
            ? filters.source === "saved"
              ? "Jobs you saved, including older postings and drafts."
              : filters.source === "linkedin"
                ? "Jobs from LinkedIn alerts and links you saved."
                : "Recent matches, LinkedIn jobs and your saved postings."
            : JOBS_INTRO[view]}
        </p>
        <JobControls search={search} onQuery={changeQuery} searching={searching} />
        {help && (
          <p>
            <a href={help.href}>{help.text}</a>
          </p>
        )}
        <span
          className={
            pagination && pagination.pages < 2 && hasResults ? styles.count : "visually-hidden"
          }
          role="status"
        >
          {pagination && hasResults
            ? `${pagination.total} ${pagination.total === 1 ? "job" : "jobs"} found`
            : ""}
        </span>
        {hasResults ? (
          <div
            className={styles.sheet}
            data-live={search.path !== path || undefined}
            aria-busy={searching}
          >
            <JobPages {...paging} />
            <ul className="job-list">
              {list.map((job) => (
                <ResultRow
                  key={job.id ?? job.alert?.postingId ?? job.rank}
                  job={job}
                  block={block}
                  checkingDetails={checkingDetails}
                />
              ))}
            </ul>
            <JobPages {...paging} bottom />
          </div>
        ) : error ? null : pending ? (
          <p className={styles.searching} role="status">
            Searching all jobs…
          </p>
        ) : filtered ? (
          <div className={styles.empty} role="status">
            <strong>No jobs match these filters.</strong>
            <p>
              Try a broader search or{" "}
              <Link href={`${href({ filters: {} })}#matched-jobs`}>clear your filters</Link>.
            </p>
          </div>
        ) : scanning ? (
          <p role="status">
            Checking for jobs… LinkedIn jobs show up here once we find a company link.
          </p>
        ) : view === "fresh" ? (
          <p>No fresh matches in this view.</p>
        ) : view === "older" ? (
          <p>No older matches in this view.</p>
        ) : view === "suggested" ? (
          <p>No other matches in this view.</p>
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
      </section>
    </div>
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
    <details className={`alert-breakdown ${styles.alerts}`}>
      <summary>
        <Mail size={17} aria-hidden="true" />
        LinkedIn alerts
        <span>{checking ? "Checking…" : `${summary.unique.toLocaleString("en-US")} postings`}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <strong>Last 30 days · All roles</strong>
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
    </details>
  );
}
