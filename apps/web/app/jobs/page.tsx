import { ArrowDown } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import {
  DUPLICATES_HEADING,
  DUPLICATES_INTRO,
  DuplicatesBody,
  pairRow,
} from "../../src/duplicates";
import { JobGrade } from "../../src/job-grade";
import { OPEN_POSTING } from "../../src/job-page";
import {
  ADDED_HEADING,
  addedRow,
  fitNote,
  JOBS_INTRO,
  JobsBody,
  jobLocation,
  jobRow,
  MORE_JOBS,
  NO_JOBS,
  NO_ROLE_JOBS,
  roleHeading,
  SEE_IN_PIPELINE,
  SEE_THAT_APPLICATION,
  scoreBlock,
  scoreHelp,
  WATCH_COMPANIES,
  WATCH_COMPANIES_LINK,
} from "../../src/jobs";
import { LoopsBody } from "../../src/loops";
import { ViewedJobs } from "../../src/nav-alerts";
import { STATUS_WORDS } from "../../src/pipeline";
import { radarCompanies } from "../../src/scanning";
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { Monogram, StatusPill } from "../../src/ui";
import { ScanStatus } from "../scan-status";
import { AddJobForm } from "./add-job-form";
import { FillDraftForm } from "./fill-draft-form";
import { NotSameButton } from "./not-same-button";
import { QueueButton } from "./queue-button";

// Asked for on every request: a new or re-scored strong match shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

// The jobs page (NS-130 slice 10, SRC-013): strong matches, best-fitting first,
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
  const params = await searchParams;
  const direct = params.direct === "true";
  const raw = params.role;
  const role = typeof raw === "string" && raw !== "" ? raw : null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const path =
    role === null ? "/jobs?strong=true" : `/jobs?role=${encodeURIComponent(role)}&strong=true`;
  const toggle = new URLSearchParams();
  if (role) toggle.set("role", role);
  if (!direct) toggle.set("direct", "true");
  const [jobs, health, setup, dupes, loops] = await Promise.all([
    readApi(deps, direct ? `${path}&direct=true` : path, JobsBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/setup", SetupBody),
    // Saved jobs that look alike (NS-284), read apart so it fails alone.
    readApi(deps, "/jobs/duplicates", DuplicatesBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  if (jobs.kind === "signed_out") redirect("/sign-in");
  const alerts = jobs.kind === "ok" ? jobs.body.linkedin : undefined;
  const list = jobs.kind === "ok" ? jobs.body.jobs.filter((job) => job.fit?.band === "queue") : [];
  // Jobs Paul added himself (NS-338): undefined from an older API, null when unreadable.
  const added = jobs.kind === "ok" ? jobs.body.added : undefined;
  // Unreadable setup blocks nothing, so an unknown never asks for what Paul added (NS-312).
  const block = scoreBlock(setup.kind === "ok" ? setup.body : null);
  const help = scoreHelp(list, block);
  return (
    <AppShell current="/jobs" health={dotStatus(health)} wide>
      <ViewedJobs ids={list.flatMap((j) => (j.id ? [j.id] : []))} />
      <div className="workspace-heading">
        <h1>{role === null ? "Jobs" : roleHeading(role)}</h1>
        <p>
          <Link href={toggle.size ? `/jobs?${toggle}` : "/jobs"}>
            {direct ? "Show all sources" : "Show direct only"}
          </Link>
        </p>
        {alerts ? (
          <details className="job-intake">
            <summary>
              LinkedIn alerts · {alerts.unique} unique{" "}
              {alerts.unique === 1 ? "listing" : "listings"} in 30 days
            </summary>
            <p>
              Across all roles, Northstar read {alerts.messages}{" "}
              {alerts.messages === 1 ? "email" : "emails"} and skipped {alerts.duplicates}{" "}
              {alerts.duplicates === 1 ? "repeat" : "repeats"}.
            </p>
            <p>
              We found {alerts.matched} open {alerts.matched === 1 ? "job" : "jobs"} on employer
              sites. Strong matches account for {alerts.strong} of those jobs.
            </p>
            <p className="muted">
              We score a job once we find it on the employer’s site. Other alerts help us choose
              which firms to check first.
            </p>
          </details>
        ) : null}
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
        ) : list.length === 0 && direct ? (
          <p>No direct-only matches yet.</p>
        ) : list.length === 0 && role === null ? (
          <>
            <p>{NO_JOBS}</p>
            <p>
              <a className="primary" href={WATCH_COMPANIES_LINK}>
                {WATCH_COMPANIES}
              </a>
            </p>
          </>
        ) : list.length === 0 ? (
          <p className="muted">{NO_ROLE_JOBS}</p>
        ) : (
          <>
            <p className="muted">{JOBS_INTRO}</p>
            {help ? (
              // No job can get a match score until this is added: say so once, as a link.
              <p>
                <a href={help.href}>{help.text}</a>
              </p>
            ) : null}
            {jobs.body.more ? <p className="muted">{MORE_JOBS}</p> : null}
          </>
        )}
      </div>
      <ScanStatus
        initial={loops.kind === "ok" ? loops.body : null}
        companies={radarCompanies(list)}
      />
      {jobs.kind === "ok" ? (
        <details className="job-intake">
          <summary>Add a job by link</summary>
          <AddJobForm main={false} />
        </details>
      ) : null}
      {list.length === 0 ? null : (
        <section className="card job-panel" aria-labelledby="matched-jobs">
          <header className="job-list-header">
            <h2 id="matched-jobs">Jobs found for you</h2>
            <span>
              Fit score <ArrowDown size={14} aria-hidden="true" />
            </span>
          </header>
          <ul className="job-list">
            {list.map((job) => {
              const j = jobRow(job, block);
              const note = fitNote(job.fit, job.why);
              return (
                <li key={j.key} className="job-list-item">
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
                        <summary>Why this match</summary>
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
                        {j.duplicate === null ? null : (
                          <p className="muted">
                            {j.duplicate.words}{" "}
                            <a href={j.duplicate.link}>{SEE_THAT_APPLICATION}</a>
                          </p>
                        )}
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
        </section>
      )}
      {/* Every job Paul added, whatever its state, so one he added never vanishes (NS-338). */}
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
                          {a.duplicate === null ? null : (
                            <p className="muted">
                              {a.duplicate.words}{" "}
                              <a href={a.duplicate.link}>{SEE_THAT_APPLICATION}</a>
                            </p>
                          )}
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
      {/* Pairs that look like one job posted twice (NS-284): only on the full list. */}
      {role !== null || jobs.kind !== "ok" ? null : dupes.kind !== "ok" ? (
        <section className="card job-panel" aria-labelledby="look-alike">
          <h2 id="look-alike">{DUPLICATES_HEADING}</h2>
          <Unreadable what="Jobs that look alike" unreachable={dupes.kind === "unreachable"} />
        </section>
      ) : dupes.body.pairs.length === 0 ? null : (
        <section className="card job-panel" aria-labelledby="look-alike">
          <h2 id="look-alike">{DUPLICATES_HEADING}</h2>
          <p className="muted">{DUPLICATES_INTRO}</p>
          <ul className="mail-list">
            {dupes.body.pairs.map(pairRow).map((p) => (
              <li key={p.key}>
                {p.jobs.map((job, index) => (
                  <div key={job.jobId}>
                    <a href={`/jobs/${encodeURIComponent(job.jobId)}`}>
                      <strong>{index === 0 ? p.first : p.second}</strong>
                    </a>
                    {job.application ? (
                      <a href={`/pipeline/${encodeURIComponent(job.application.id)}`}>
                        {(STATUS_WORDS as Record<string, string>)[job.application.status] ??
                          "View application"}
                      </a>
                    ) : (
                      <span className="muted">
                        {job.application === null
                          ? "No application yet"
                          : "Open the job to check its status"}
                      </span>
                    )}
                  </div>
                ))}
                <span className="muted">{p.alike}</span>
                <NotSameButton suggestionId={p.suggestionId} label={p.first} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </AppShell>
  );
}
