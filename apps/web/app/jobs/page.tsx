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
import { OPEN_POSTING } from "../../src/job-page";
import {
  ADDED_HEADING,
  addedRow,
  JOBS_INTRO,
  JobsBody,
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
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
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
  const raw = (await searchParams).role;
  const role = typeof raw === "string" && raw !== "" ? raw : null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const path =
    role === null ? "/jobs?strong=true" : `/jobs?role=${encodeURIComponent(role)}&strong=true`;
  const [jobs, health, setup, dupes] = await Promise.all([
    readApi(deps, path, JobsBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/setup", SetupBody),
    // Saved jobs that look alike (NS-284), read apart so it fails alone.
    readApi(deps, "/jobs/duplicates", DuplicatesBody),
  ]);
  if (jobs.kind === "signed_out") redirect("/sign-in");
  const list = jobs.kind === "ok" ? jobs.body.jobs.filter((job) => job.fit?.band === "queue") : [];
  // Jobs Paul added himself (NS-338): undefined from an older API, null when unreadable.
  const added = jobs.kind === "ok" ? jobs.body.added : undefined;
  // Unreadable setup blocks nothing, so an unknown never asks for what Paul added (NS-312).
  const block = scoreBlock(setup.kind === "ok" ? setup.body : null);
  const help = scoreHelp(list, block);
  return (
    <AppShell current="/jobs" health={dotStatus(health)} wide>
      <div className="workspace-heading">
        <h1>{role === null ? "Jobs" : roleHeading(role)}</h1>
        {role === null ? null : (
          <p>
            <a href="/jobs">All jobs</a>
          </p>
        )}
        {jobs.kind !== "ok" ? (
          <Unreadable what="Your jobs" unreachable={jobs.kind === "unreachable"} />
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
      {jobs.kind === "ok" ? (
        <details className="job-intake">
          <summary>Add a job by link</summary>
          <AddJobForm main={false} />
        </details>
      ) : null}
      {list.length === 0 ? null : (
        <section className="card job-panel" aria-labelledby="matched-jobs">
          <h2 id="matched-jobs">Jobs found for you</h2>
          <ul className="mail-list">
            {list
              .map((job) => jobRow(job, block))
              .map((j) => (
                <li key={j.key}>
                  {/* The title opens the job's own page (the job queue, slice 1); the posting
                      itself opens from there or from its own link below. */}
                  {j.page === null ? (
                    <strong>{j.title}</strong>
                  ) : (
                    <Link href={j.page}>
                      <strong>{j.title}</strong>
                    </Link>
                  )}
                  <span className="muted">
                    {j.where} · {j.posted}
                  </span>
                  {j.link === null ? null : (
                    <a href={j.link} target="_blank" rel="noopener noreferrer">
                      {OPEN_POSTING}
                    </a>
                  )}
                  <span className="status-label status-word">{j.fit}</span>
                  {/* Why it matched matters once Paul is deciding, not at a glance (NS-301). */}
                  {j.why.length === 0 ? null : (
                    <details>
                      <summary>Why this match</summary>
                      <ul className="muted" aria-label="Why this score">
                        {j.why.map((line, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {j.duplicate === null ? null : (
                    <span className="muted">
                      {j.duplicate.words} <a href={j.duplicate.link}>{SEE_THAT_APPLICATION}</a>
                    </span>
                  )}
                  {j.sameCompany === null ? null : <span className="muted">{j.sameCompany}</span>}
                  {j.notQueued === null ? null : <span className="muted">{j.notQueued}</span>}
                  {j.application !== null ? (
                    <span>
                      {j.application.words} <a href={j.application.link}>{SEE_IN_PIPELINE}</a>
                    </span>
                  ) : j.queueId !== null ? (
                    <QueueButton jobId={j.queueId} label={j.title} />
                  ) : null}
                </li>
              ))}
          </ul>
        </section>
      )}
      {/* Every job Paul added, whatever its state, so one he added never vanishes (NS-338). */}
      {added === undefined || (added !== null && added.length === 0) ? null : (
        <section className="card job-panel" aria-labelledby="added-by-you">
          <h2 id="added-by-you">{ADDED_HEADING}</h2>
          {added === null ? (
            <Unreadable what="The jobs you added" />
          ) : (
            <ul className="mail-list">
              {added.map(addedRow).map((a) => (
                // The anchor "See it in Jobs" opens; :target marks the row it lands on.
                <li key={a.key} id={a.anchor} className="added-job">
                  <Link href={a.page}>
                    <strong>{a.title}</strong>
                  </Link>
                  <span className="muted">{a.where}</span>
                  {a.link === null ? null : (
                    <a href={a.link} target="_blank" rel="noopener noreferrer">
                      {OPEN_POSTING}
                    </a>
                  )}
                  <span className="status-label status-word">{a.state}</span>
                  {a.application !== null ? (
                    <span>
                      {a.application.words} <a href={a.application.link}>{SEE_IN_PIPELINE}</a>
                    </span>
                  ) : a.queueId !== null ? (
                    <QueueButton jobId={a.queueId} label={a.title} />
                  ) : null}
                  {a.duplicate === null ? null : (
                    <span className="muted">
                      {a.duplicate.words} <a href={a.duplicate.link}>{SEE_THAT_APPLICATION}</a>
                    </span>
                  )}
                  {a.sameCompany === null ? null : <span className="muted">{a.sameCompany}</span>}
                  {a.notQueued === null ? null : <span className="muted">{a.notQueued}</span>}
                  {a.fill === null ? null : <FillDraftForm {...a.fill} />}
                </li>
              ))}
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
                <strong>{p.first}</strong>
                <strong>{p.second}</strong>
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
