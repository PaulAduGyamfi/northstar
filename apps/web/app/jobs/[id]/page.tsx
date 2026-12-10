import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  BACK_TO_JOBS,
  DESCRIPTION_HEADING,
  JobDetailBody,
  jobPageView,
  NO_DESCRIPTION,
  OPEN_POSTING,
  SEE_APPLICATION,
} from "../../../src/job-page";
import { SEE_THAT_APPLICATION } from "../../../src/jobs";
import { REMOVED_LINE } from "../../../src/queue-actions";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { PutBack, QueueActions } from "../../queue-actions";
import { QueueButton } from "../queue-button";
import { JobResume } from "./job-resume";

// Asked for on every request: a new score or application shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// One job's own page (the job queue, slice 1): what the job is, what it pays when the posting
// says, where, how well it fits and why, its description as plain text, the posting's link and
// its application. Jobs, Activity's new matches and an application's peek drawer link here.
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  // Only a uuid is ever put into the API path.
  const [found, health] = await Promise.all([
    UUID.test(id)
      ? readApi(deps, `/jobs/detail?id=${id}`, JobDetailBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (found.kind === "signed_out") redirect("/sign-in");
  const job = found.kind === "ok" ? jobPageView(found.body) : null;
  return (
    <AppShell current="/jobs" health={dotStatus(health)}>
      <p>
        <Link href="/jobs">{BACK_TO_JOBS}</Link>
      </p>
      <div className="card job-page">
        {job !== null ? (
          <>
            <h1>{job.title}</h1>
            <p className="muted">
              {job.where} · {job.posted}
            </p>
            {job.state === null ? null : <p>{job.state}</p>}
            <dl className="job-facts">
              <dt>Pay</dt>
              <dd>{job.pay}</dd>
              <dt>Fit</dt>
              <dd>
                <span className="status-label status-word">{job.fit}</span>
              </dd>
            </dl>
            {job.why.length === 0 ? null : (
              <ul className="muted" aria-label="Why this score">
                {job.why.map((line, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            {job.application !== null ? (
              <p>
                <span className="status-label status-word">{job.application.words}</span>{" "}
                <Link href={job.application.href}>{SEE_APPLICATION}</Link>
              </p>
            ) : null}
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
            {job.duplicate === null ? null : (
              <p className="muted">
                {job.duplicate.words} <a href={job.duplicate.link}>{SEE_THAT_APPLICATION}</a>
              </p>
            )}
            {job.sameCompany === null ? null : <p className="muted">{job.sameCompany}</p>}
            {job.notQueued === null ? null : <p className="muted">{job.notQueued}</p>}
            {job.link === null ? null : (
              <p>
                <a href={job.link} target="_blank" rel="noopener noreferrer">
                  {OPEN_POSTING}
                </a>
              </p>
            )}
            {/* NS-413: the resume this job sends now, where each line came from, and Paul's choices. */}
            <section aria-labelledby="resume-for-job">
              <h2 id="resume-for-job">Your resume for this job</h2>
              <JobResume jobId={id} />
            </section>
            <section aria-labelledby="about-the-job">
              <h2 id="about-the-job">{DESCRIPTION_HEADING}</h2>
              {job.description.length === 0 ? (
                <p className="muted">{NO_DESCRIPTION}</p>
              ) : (
                <div className="job-description">
                  {job.description.map((line, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the posting's lines, in order.
                    <p key={i} className="job-line">
                      {line}
                    </p>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : found.kind === "error" && found.status === 404 ? (
          <p className="muted">That job doesn't exist.</p>
        ) : (
          <Unreadable what="This job" unreachable={found.kind === "unreachable"} />
        )}
      </div>
    </AppShell>
  );
}
