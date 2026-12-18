import { ChartNoAxesColumn, ChevronDown } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { rowPill } from "../../../src/activity-feed";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { parseJobDescription, type TextSegment } from "../../../src/job-description";
import { JobGrade } from "../../../src/job-grade";
import {
  BACK_TO_JOBS,
  DESCRIPTION_HEADING,
  JobDetailBody,
  jobPageView,
  NO_DESCRIPTION,
  OPEN_POSTING,
  SEE_APPLICATION,
} from "../../../src/job-page";
import { fitNote } from "../../../src/jobs";
import { WarmPaths } from "../../../src/network";
import { PickupTime } from "../../../src/pickup-time";
import { TimelineBody, watchPickup } from "../../../src/pipeline";
import { isWorking } from "../../../src/progress";
import { REMOVED_LINE } from "../../../src/queue-actions";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { Monogram, StatusPill } from "../../../src/ui";
import { retryStatusRead } from "../../../src/visible-refresh";
import { PutBack, QueueActions } from "../../queue-actions";
import { RefreshWhileWorking } from "../../refresh-while-working";
import { WarmPathsCard } from "../../warm-paths";
import { DuplicateNotice } from "../duplicate-notice";
import { QueueButton } from "../queue-button";
import { JobResume } from "./job-resume";

// Asked for on every request: a new score or application shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function renderSegments(segments: readonly TextSegment[]) {
  return segments.map((seg, i) =>
    seg.strong ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: fixed inline segment order
      <strong key={i}>{seg.text}</strong>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: fixed inline segment order
      <span key={i}>{seg.text}</span>
    ),
  );
}

// One job's own page (the job queue, slice 1): what the job is, what it pays when the posting
// says, where, how well it fits and why, its description formatted as plain structured text, the
// posting's link and its application.
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  // Only a uuid is ever put into the API path.
  const [found, health, warm] = await Promise.all([
    UUID.test(id)
      ? readApi(deps, `/jobs/detail?id=${id}`, JobDetailBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
    readApi(deps, "/system/health", HealthBody),
    // Who Paul knows at the company (NS-531); read apart, so it can fail alone.
    UUID.test(id)
      ? readApi(deps, `/network/job?id=${id}`, WarmPaths)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
  ]);
  if (found.kind === "signed_out") redirect("/sign-in");
  const job = found.kind === "ok" ? jobPageView(found.body) : null;
  // The employer as the posting names it, for the warm-path card (NS-531).
  const jobCompany = found.kind === "ok" ? found.body.company : null;
  const companyName = found.kind === "ok" ? (found.body.company ?? found.body.title ?? "") : "";
  const fit = found.kind === "ok" ? found.body.fit : null;
  const evidence = found.kind === "ok" ? found.body.why : null;
  const note = fitNote(fit, evidence);
  const skills = evidence?.mustHave;
  // Opening a queued job from Applications should retain the current step and check time.
  // Do not request individual timelines for the jobs list.
  const timeline =
    job?.queue && UUID.test(job.queue.applicationId)
      ? await readApi(deps, `/applications/timeline?id=${job.queue.applicationId}`, TimelineBody)
      : null;
  const app =
    timeline?.kind === "ok" && timeline.body.application.applicationId === job?.queue?.applicationId
      ? timeline.body.application
      : null;
  const status = app && rowPill(app);
  // Sending jobs have left the queue, so their status comes from the job itself.
  const working = app
    ? !app.openFailure && (watchPickup(app) || isWorking(app.progress))
    : retryStatusRead(timeline) ||
      (found.kind === "ok" && found.body.application?.status === "submitting");
  const blocks = job ? parseJobDescription(job.description) : [];
  return (
    <AppShell current="/jobs" health={dotStatus(health)}>
      <Link href="/jobs" className="settings-back">
        {BACK_TO_JOBS}
      </Link>
      <div className="card job-page">
        {job !== null ? (
          <>
            <div className="job-overview">
              <div>
                <header className="detail-header">
                  <Monogram name={companyName} size="lg" />
                  <div className="detail-header-text">
                    <h1>{job.title}</h1>
                    <p className="detail-header-meta">
                      {job.where} · {job.posted}
                    </p>
                  </div>
                </header>
                {job.state === null ? null : <p className="muted">{job.state}</p>}
                <dl className="job-facts-grid">
                  <div className="job-fact">
                    <dt>Pay</dt>
                    <dd>{job.pay}</dd>
                  </div>
                  {job.application !== null ? (
                    <div className="job-fact">
                      <dt>Application</dt>
                      <dd>
                        {app && status ? (
                          <div className="application-info">
                            <StatusPill tone={status.tone}>{status.words}</StatusPill>
                            <PickupTime app={app} refreshAfterUndo />
                          </div>
                        ) : (
                          <span>{job.application.words} </span>
                        )}
                        {working ? <RefreshWhileWorking /> : null}
                        <Link href={job.application.href}>{SEE_APPLICATION}</Link>
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </div>
              <div className="job-fit">
                <JobGrade expanded score={fit?.score} band={fit?.band} words={job.fit} />
                {skills &&
                  skills.total > 0 &&
                  skills.matched >= 0 &&
                  skills.matched <= skills.total && (
                    <p>
                      Your experience covers {skills.matched} of {skills.total} must-haves.
                    </p>
                  )}
                {note && (
                  <p className="job-fit-note" aria-hidden="true">
                    {note}
                  </p>
                )}
              </div>
            </div>
            {job.why.length === 0 ? null : (
              <details className="job-fit-evidence">
                <summary className="job-fit-toggle">
                  <ChartNoAxesColumn className="job-fit-icon" size={17} aria-hidden="true" />
                  Why this score
                  <ChevronDown className="job-fit-chevron" size={17} aria-hidden="true" />
                </summary>
                <ul className="job-why-list">
                  {job.why.map((line, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
            <div className="job-actions-bar">
              {job.queue !== null ? (
                <QueueActions
                  applicationId={job.queue.applicationId}
                  kept={job.queue.kept}
                  canStar={job.queue.canStar}
                />
              ) : job.putBack !== null ? (
                <PutBack applicationId={job.putBack} line={REMOVED_LINE} />
              ) : job.queueId !== null ? (
                <QueueButton jobId={job.queueId} label={job.title} />
              ) : null}
              {job.link === null ? null : (
                <a
                  href={job.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="peek-action"
                >
                  {OPEN_POSTING}
                </a>
              )}
            </div>
            <DuplicateNotice match={job.duplicate} label={job.title} />
            {job.sameCompany === null ? null : <p className="muted">{job.sameCompany}</p>}
            {job.notQueued === null ? null : <p className="muted">{job.notQueued}</p>}
            {job.pressSubmit === null ? null : <p className="muted">{job.pressSubmit}</p>}
            {/* NS-531: who Paul knows at this company. */}
            <WarmPathsCard view={warm.kind === "ok" ? warm.body : null} company={jobCompany} />
            {/* NS-413: the resume this job sends now, where each line came from, and Paul's choices. */}
            <section className="detail-section" aria-labelledby="resume-for-job">
              <h2 id="resume-for-job" className="visually-hidden">
                Your resume for this job
              </h2>
              <JobResume jobId={id} jobTitle={job.title} />
            </section>
            <section className="detail-section" aria-labelledby="about-the-job">
              <h2 id="about-the-job">{DESCRIPTION_HEADING}</h2>
              {blocks.length === 0 ? (
                <p className="muted">{NO_DESCRIPTION}</p>
              ) : (
                <div className="job-description">
                  {blocks.map((block, i) => {
                    if (block.kind === "heading") {
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered posting blocks
                        <h3 key={i} className="job-desc-heading">
                          {block.text}
                        </h3>
                      );
                    }
                    if (block.kind === "bullets") {
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered posting blocks
                        <ul key={i} className="job-desc-list">
                          {block.items.map((item, j) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered items
                            <li key={j}>{renderSegments(item)}</li>
                          ))}
                        </ul>
                      );
                    }
                    if (block.kind === "numbered") {
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered posting blocks
                        <ol key={i} className="job-desc-ol">
                          {block.items.map((item, j) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered items
                            <li key={j}>{renderSegments(item)}</li>
                          ))}
                        </ol>
                      );
                    }
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered posting blocks
                      <p key={i} className="job-desc-p">
                        {renderSegments(block.segments)}
                      </p>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : found.kind === "error" && found.status === 404 ? (
          <p className="muted">That job doesn't exist.</p>
        ) : (
          <>
            <Unreadable what="This job" unreachable={found.kind === "unreachable"} />
            {retryStatusRead(found) ? <RefreshWhileWorking /> : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
