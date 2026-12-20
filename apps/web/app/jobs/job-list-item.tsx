import { ArrowUpRight, Bookmark, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { JobGrade } from "../../src/job-grade";
import {
  addedRow,
  fitNote,
  type JobView,
  jobLocation,
  jobRow,
  OPEN_UNVERIFIED,
  type ScoreBlock,
  SEE_IN_PIPELINE,
} from "../../src/jobs";
import { Monogram, StatusPill } from "../../src/ui";
import { DuplicateNotice } from "./duplicate-notice";
import { FillDraftForm } from "./fill-draft-form";
import { JobConnections } from "./job-connections";
import { QueueButton } from "./queue-button";
import { RemoveSavedJob } from "./remove-saved-job";

export function JobListItem({
  job,
  block,
  checkingDetails = false,
}: {
  job: JobView;
  block: ScoreBlock;
  checkingDetails?: boolean;
}) {
  const item = useRef<HTMLLIElement>(null);
  const added =
    job.state && job.id && job.application !== undefined
      ? addedRow({ ...job, id: job.id, state: job.state, application: job.application }, block)
      : null;
  const row = added ?? jobRow(job, block, checkingDetails);
  const fit = job.alert && !job.id ? null : job.fit;
  const note = fit && fitNote(fit, job.why);
  const location = jobLocation(job);
  return (
    <li
      ref={item}
      id={added?.anchor}
      className={added ? "job-list-item added-job" : "job-list-item"}
    >
      <Monogram name={job.company ?? job.title ?? ""} />
      <div className="job-list-heading">
        <div className="job-list-origin">
          <span className="employer">{job.company ?? "Company unknown"}</span>
          {job.saved && (
            <span className="job-saved">
              <Bookmark size={12} fill="currentColor" aria-hidden="true" />
              Saved by you
            </span>
          )}
          {job.alert && <span className="job-alert">From an alert</span>}
          {/* NS-592: neutral, and it never names the job site. */}
          {row.openUnverified ? (
            <span className="badge" data-tone="quiet" title={row.openUnverified}>
              {OPEN_UNVERIFIED}
            </span>
          ) : null}
        </div>
        {row.page === null ? (
          <span className="job-list-title">{row.title}</span>
        ) : (
          <Link href={row.page} className="job-list-title">
            {row.title}
          </Link>
        )}
        {(location || row.posted) && (
          <p className="job-list-meta">
            {location && <span>{location}</span>}
            {row.posted && <span>{row.posted}</span>}
          </p>
        )}
      </div>
      {fit || !added || job.state === "ready" ? (
        <JobGrade score={fit?.score} band={fit?.band} words={row.fit} />
      ) : null}
      {added && job.state !== "ready" && (
        <StatusPill tone={job.state === "closed" ? "closed" : "queue"}>{added.state}</StatusPill>
      )}
      {job.id && <JobConnections key={job.id} jobId={job.id} row={item} />}
      {note && (
        <p className="job-fit-note" aria-hidden="true">
          {note}
        </p>
      )}
      {row.duplicate || row.sameCompany || row.notQueued || row.pressSubmit ? (
        <div className="job-list-notes">
          <DuplicateNotice match={row.duplicate} label={row.title} />
          {row.sameCompany === null ? null : <p className="muted">{row.sameCompany}</p>}
          {row.notQueued === null ? null : <p className="muted">{row.notQueued}</p>}
          {row.pressSubmit ? <p className="muted">{row.pressSubmit}</p> : null}
        </div>
      ) : null}
      <div className="job-list-footer">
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
        {row.link && (
          <a
            href={row.link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open posting: ${row.title}`}
          >
            Open posting
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        )}
        {added && (
          <RemoveSavedJob
            jobId={added.key}
            label={row.title}
            draft={!job.saved && job.state === "draft"}
          />
        )}
      </div>
      {row.application !== null ? (
        <div className="job-list-progress">
          <span>{row.application.words}</span>
          <a href={row.application.link}>{SEE_IN_PIPELINE}</a>
        </div>
      ) : row.queueId !== null ? (
        <QueueButton jobId={row.queueId} label={row.title} />
      ) : null}
      {added?.fill && <FillDraftForm {...added.fill} />}
    </li>
  );
}
