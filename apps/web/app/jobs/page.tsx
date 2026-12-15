import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Link2,
  ListFilter,
  SlidersHorizontal,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { JobGrade } from "../../src/job-grade";
import { OPEN_POSTING } from "../../src/job-page";
import {
  ADDED_HEADING,
  addedRow,
  fitNote,
  JOB_VIEWS,
  JOBS_INTRO,
  JobsBody,
  type JobsView,
  jobLocation,
  jobRow,
  jobSearch,
  matchesView,
  NO_JOBS,
  NO_ROLE_JOBS,
  roleHeading,
  SEE_IN_PIPELINE,
  scoreBlock,
  scoreHelp,
  WATCH_COMPANIES,
  WATCH_COMPANIES_LINK,
} from "../../src/jobs";
import { LoopsBody } from "../../src/loops";
import { ViewedJobs } from "../../src/nav-alerts";
import { radarCompanies } from "../../src/scanning";
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { Monogram, StatusPill } from "../../src/ui";
import { ScanStatus } from "../scan-status";
import { AddJobForm } from "./add-job-form";
import { DuplicateNotice } from "./duplicate-notice";
import { FillDraftForm } from "./fill-draft-form";
import { LinkedInAlerts } from "./linkedin-alerts";
import { QueueButton } from "./queue-button";
import { RemoveSavedJob } from "./remove-saved-job";

// Asked for on every request: a new or re-scored strong match shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

// The jobs page (NS-130 slice 10, SRC-013): recent strong matches first,
// each with where it is, how fresh, how well it fits and a link to the posting.
// `?role=` narrows it to one role family; each direction on /career-dna links here. Read-only.
// Since slice 11 each job lists why it scored as it did (UX-014), under its score.
// Signed out redirects to sign-in. Jobs is one of the nav's five tabs (NS-328).
// Since NS-293 each job without an application has "Prepare an application", and one with an
// application links to it in My applications.
export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view, role, direct, href, path } = jobSearch(await searchParams);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [jobs, health, setup, loops] = await Promise.all([
    readApi(deps, path, JobsBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  if (jobs.kind === "signed_out") redirect("/sign-in");
  const pagination = jobs.kind === "ok" ? jobs.body.pagination : undefined;
  const list =
    jobs.kind !== "ok"
      ? []
      : pagination
        ? jobs.body.jobs
        : jobs.body.jobs.filter((job) => matchesView(job, view));
  // Jobs Paul added himself (NS-338): undefined from an older API, null when unreadable.
  const added = jobs.kind === "ok" ? jobs.body.added : undefined;
  // Unreadable setup blocks nothing, so an unknown never asks for what Paul added (NS-312).
  const block = scoreBlock(setup.kind === "ok" ? setup.body : null);
  const help = scoreHelp(list, block);
  return (
    <AppShell current="/jobs" health={dotStatus(health)} wide>
      <ViewedJobs ids={list.flatMap((j) => (j.id ? [j.id] : []))} />
      <div className="workspace-heading">
        <div className="jobs-heading">
          <h1>
            {role === null ? (view === "fresh" ? "Fresh matches" : "Jobs") : roleHeading(role)}
          </h1>
          <div className="job-tools">
            <Link href={href({ direct: !direct })} data-direct={direct}>
              <ListFilter size={16} aria-hidden="true" />
              {direct ? "Show all sources" : "Show direct only"}
            </Link>
            <Link href="/settings/jobs">
              <SlidersHorizontal size={16} aria-hidden="true" />
              Job preferences
            </Link>
          </div>
        </div>
        <LinkedInAlerts coverage={jobs.kind === "ok" ? jobs.body.linkedin : undefined} />
        <nav aria-label="Job matches" className="mt-3 grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
          {JOB_VIEWS.map(([key, label]) => (
            <Link
              key={key}
              href={href({ view: key })}
              prefetch={false}
              aria-current={key === view ? "page" : undefined}
              className="inline-flex min-h-(--tap) items-center justify-center rounded-full px-3 text-sub font-semibold text-ink no-underline hover:bg-hover aria-[current=page]:bg-action aria-[current=page]:text-on-action"
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="muted">{JOBS_INTRO[view]}</p>
        {direct ? (
          <p className="muted">
            Direct only includes jobs seen on employer boards that Northstar hasn’t seen in your
            feeds or LinkedIn alerts. Other sites may also list them.
          </p>
        ) : null}
        {role === null ? null : (
          <p>
            <a href="/jobs">All jobs</a>
          </p>
        )}
        {jobs.kind !== "ok" ? (
          <Unreadable what="Your jobs" unreachable={jobs.kind === "unreachable"} />
        ) : list.length === 0 && view === "fresh" ? (
          <p>No fresh matches in this view.</p>
        ) : list.length === 0 && view === "older" ? (
          <p>No older matches in this view.</p>
        ) : list.length === 0 && view === "suggested" ? (
          <p>No other matches in this view.</p>
        ) : list.length === 0 && direct ? (
          <p>No direct-only matches yet.</p>
        ) : list.length === 0 && role === null ? (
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
        ) : list.length === 0 ? (
          <p className="muted">{NO_ROLE_JOBS}</p>
        ) : help ? (
          <p>
            <a href={help.href}>{help.text}</a>
          </p>
        ) : null}
      </div>
      <ScanStatus
        initial={loops.kind === "ok" ? loops.body : null}
        companies={radarCompanies(list)}
      />
      {jobs.kind === "ok" ? (
        <details className="job-intake">
          <summary>
            <Link2 size={18} aria-hidden="true" />
            Add a job by link
            <ChevronDown size={16} className="job-fit-chevron" aria-hidden="true" />
          </summary>
          <AddJobForm main={false} />
        </details>
      ) : null}
      {list.length === 0 ? null : (
        <section className="card job-panel" aria-labelledby="matched-jobs">
          <header className="job-list-header">
            <h2 id="matched-jobs">Jobs found for you</h2>
            {pagination && (
              <span>
                {pagination.total} {pagination.total === 1 ? "match" : "matches"}
              </span>
            )}
          </header>
          <JobPages pagination={pagination} href={href} />
          <ul className="job-list">
            {list.map((job) => {
              const j = jobRow(job, block);
              const note = fitNote(job.fit, job.why);
              return (
                <li key={job.id ?? j.key} className="job-list-item">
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
                          {[jobLocation(job), j.posted].filter(Boolean).join(" · ")}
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
                      {j.link === null ? null : (
                        <a href={j.link} target="_blank" rel="noopener noreferrer">
                          {OPEN_POSTING}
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
      )}
      {/* Saved jobs and source drafts, excluding explicit removals. */}
      {added === undefined || (added !== null && added.length === 0) ? null : (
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
              {added.map((raw) => {
                const a = addedRow(raw);
                return (
                  // The anchor "See it in Jobs" opens; :target marks the row it lands on.
                  <li key={a.key} id={a.anchor} className="job-list-item added-job">
                    <Monogram name={raw.company ?? raw.title ?? ""} />
                    <div className="job-list-body">
                      <div className="job-list-top">
                        <div className="job-list-heading">
                          <span className="employer">{a.where}</span>
                          <Link href={a.page} className="job-list-title">
                            {a.title}
                          </Link>
                        </div>
                        <JobGrade
                          score={raw.fit?.score}
                          band={raw.fit?.band}
                          words={raw.state === "ready" ? a.state : undefined}
                        />
                      </div>
                      {raw.state !== "ready" && (
                        <StatusPill tone={raw.state === "closed" ? "closed" : "queue"}>
                          {a.state}
                        </StatusPill>
                      )}
                      {a.duplicate || a.sameCompany || a.notQueued ? (
                        <div className="job-list-notes">
                          <DuplicateNotice match={a.duplicate} label={a.title} />
                          {a.sameCompany === null ? null : <p className="muted">{a.sameCompany}</p>}
                          {a.notQueued === null ? null : <p className="muted">{a.notQueued}</p>}
                        </div>
                      ) : null}
                      <div className="job-list-footer">
                        {a.application !== null ? (
                          <span>
                            {a.application.words} <a href={a.application.link}>{SEE_IN_PIPELINE}</a>
                          </span>
                        ) : a.queueId !== null ? (
                          <QueueButton jobId={a.queueId} label={a.title} />
                        ) : null}
                        <RemoveSavedJob jobId={raw.id} label={a.title} />
                        {a.link === null ? null : (
                          <a href={a.link} target="_blank" rel="noopener noreferrer">
                            {OPEN_POSTING}
                          </a>
                        )}
                      </div>
                      {a.fill === null ? null : <FillDraftForm {...a.fill} />}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </AppShell>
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
