import { ArrowUpRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { JobGrade } from "../../src/job-grade";
import { OPEN_POSTING } from "../../src/job-page";
import {
  type AddedJobView,
  addedRow,
  fitNote,
  type JobView,
  jobLocation,
  jobRow,
  type ScoreBlock,
  SEE_IN_PIPELINE,
} from "../../src/jobs";
import { Monogram, StatusPill } from "../../src/ui";
import { DuplicateNotice } from "./duplicate-notice";
import { FillDraftForm } from "./fill-draft-form";
import { QueueButton } from "./queue-button";
import { RemoveSavedJob } from "./remove-saved-job";

// Keep the same evidence, detail page and application controls wherever a job
// appears. Saved drafts retain their edit form and stable deep-link anchor.
export function JobListItem({
  job,
  block,
  checkingDetails = false,
}: {
  job: JobView | AddedJobView;
  block: ScoreBlock;
  checkingDetails?: boolean;
}) {
  const row =
    "state" in job
      ? { ...addedRow(job, block), savedState: job.state }
      : { ...jobRow(job, block, checkingDetails), savedState: null };
  const saved = row.savedState ? row : null;
  const alert = "alert" in job && job.alert;
  const fit = alert && !job.id ? null : job.fit;
  const note = fit && fitNote({ reason: null, stretch: false, ...fit }, job.why);
  const metadata = [jobLocation(job), alert && "LinkedIn alert"].filter(Boolean).join(" · ");
  const company = saved ? saved.where : job.company;
  return (
    <li id={saved?.anchor} className={saved ? "job-list-item added-job" : "job-list-item"}>
      <Monogram name={job.company ?? job.title ?? ""} />
      <div className="job-list-body">
        <div className="job-list-top">
          <div className="job-list-heading">
            {company && <span className="employer">{company}</span>}
            {row.page === null ? (
              <span className="job-list-title">{row.title}</span>
            ) : (
              <Link href={row.page} className="job-list-title">
                {row.title}
              </Link>
            )}
            {(metadata || row.posted) && (
              <p className="job-list-meta">
                {metadata && <span>{metadata}</span>}
                {row.posted && <span>{row.posted}</span>}
              </p>
            )}
          </div>
          {fit || !saved || saved.savedState === "ready" ? (
            <JobGrade score={fit?.score} band={fit?.band} words={row.fit} />
          ) : null}
        </div>
        {saved && saved.savedState !== "ready" && (
          <StatusPill tone={saved.savedState === "closed" ? "closed" : "queue"}>
            {saved.state}
          </StatusPill>
        )}
        {note && (
          <p className="job-fit-note" aria-hidden="true">
            {note}
          </p>
        )}
        {row.why.length > 0 && (
          <details className="job-list-why">
            <summary>
              Why this match
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <ul className="job-why-list" aria-label="Why this score">
              {row.why.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                <li key={i}>{line}</li>
              ))}
            </ul>
          </details>
        )}
        {row.duplicate || row.sameCompany || row.notQueued ? (
          <div className="job-list-notes">
            <DuplicateNotice match={row.duplicate} label={row.title} />
            {row.sameCompany === null ? null : <p className="muted">{row.sameCompany}</p>}
            {row.notQueued === null ? null : <p className="muted">{row.notQueued}</p>}
          </div>
        ) : null}
        <div className="job-list-footer">
          {row.application !== null ? (
            <span>
              {row.application.words} <a href={row.application.link}>{SEE_IN_PIPELINE}</a>
            </span>
          ) : row.queueId !== null ? (
            <QueueButton jobId={row.queueId} label={row.title} />
          ) : null}
          {row.page && (
            <Link href={row.page} aria-label={`See the job: ${row.title}`}>
              See the job
            </Link>
          )}
          {saved && <RemoveSavedJob jobId={saved.key} label={row.title} />}
          {row.link === null ? null : (
            <a href={row.link} target="_blank" rel="noopener noreferrer">
              {alert ? "Open company posting" : OPEN_POSTING}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
        </div>
        {saved?.fill && <FillDraftForm {...saved.fill} />}
      </div>
    </li>
  );
}
