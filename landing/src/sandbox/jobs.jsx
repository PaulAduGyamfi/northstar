import { JobControls, JobPages } from "@web/app/jobs/job-browse";
import styles from "@web/app/jobs/job-browse.module.css";
import { JobListItem } from "@web/app/jobs/job-list-item";
import { QueueButton } from "@web/app/jobs/queue-button";
import { ScanStatus } from "@web/app/scan-status";
import { JobGrade } from "@web/src/job-grade";
import { JOB_VIEWS, jobSearch, matchesView, whyLines } from "@web/src/jobs";
import { Monogram } from "@web/src/ui";
import { loops } from "./client-fetch";
import Link, { go } from "./navigation";
import { roles } from "./roles";

const order = {
  newest: (a, b) => a.ageHours - b.ageHours,
  company: (a, b) => a.company.localeCompare(b.company),
  fit: (a, b) => b.score - a.score,
  "": (a, b) => a.rank - b.rank,
};

export function SampleScan() {
  return <ScanStatus initial={loops()} companies={roles.slice(0, 4).map((j) => j.company)} />;
}

// Activity and Jobs reveal the same matches as the first sample scan advances.
export function visibleJobs(data) {
  return roles
    .filter((job) => {
      if (data.hasScanned) return true;
      if (job.id === "vercel") return false;
      return job.id !== "github" || data.now - data.scanStart >= 1600;
    })
    .map((job) => {
      const item = data.items.find((i) => i.id === job.id && i.stage !== "declined");
      const application = item ? { id: item.id, open: true, status: status[item.stage] } : null;
      return { ...job, application };
    });
}

export function Jobs({ data, params }) {
  const search = jobSearch(params);
  const { view, filters, sort, href } = search;
  const { q, work, source, score, age } = filters;
  const matches = visibleJobs(data)
    .filter((job) => {
      if (!matchesView(job, view)) return false;
      if ((work && job.remote !== work) || (age && job.ageHours > 24 * Number(age))) return false;
      if (score === "unscored" || Number(score) > job.score) return false;
      if (
        (source === "direct" && job.alert) ||
        (source === "saved" && !job.saved) ||
        (source === "alerts" && !job.alert)
      )
        return false;
      const haystack = [job.title, job.company, job.place, job.location, job.remote]
        .join(" ")
        .toLowerCase();
      return q
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((term) => haystack.includes(term));
    })
    .sort(order[sort]);
  const total = matches.length;
  const pages = Math.ceil(total / 4);
  const page = Math.min(Number(params.page) || 1, pages || 1);
  const start = (page - 1) * 4;
  const pageJobs = matches.slice(start, start + 4);
  const paging = {
    pagination: { total, page, pages },
    first: start + 1,
    last: start + pageJobs.length,
    href,
  };

  return (
    <>
      <div className="workspace-heading">
        <div className="page-title">
          <h1>Jobs</h1>
          <Link className="secondary" href="/settings">
            Job preferences
          </Link>
        </div>
      </div>
      <SampleScan />
      <section className={"card job-panel " + styles.results} aria-labelledby="matched-jobs">
        <header className={styles.heading}>
          <h2 id="matched-jobs" tabIndex={-1}>
            Browse jobs
          </h2>
          <nav className={styles.tabs} aria-label="Job matches">
            {JOB_VIEWS.map(([key, label]) => (
              <Link
                key={key}
                aria-current={view === key ? "page" : undefined}
                href={href({ view: key }) + "#matched-jobs"}
              >
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <p className={styles.caption}>
          Open a job to see why it fits, or prepare an application to try the full process.
        </p>
        <JobControls
          key={[sort, view, work, source, age, score].join("-")}
          search={search}
          onQuery={(q) =>
            go(href({ filters: { ...filters, q } }), { scroll: false, replace: true })
          }
        />
        {!total ? (
          <div className={styles.empty} role="status">
            <strong>No jobs match these filters.</strong>
            <p>
              Try another title or <Link href="/jobs#matched-jobs">show all matches</Link>.
            </p>
          </div>
        ) : (
          <div className={styles.sheet}>
            {pages === 1 ? (
              <span className={styles.count} role="status">
                {total} {total === 1 ? "job" : "jobs"} found
              </span>
            ) : (
              <JobPages {...paging} />
            )}
            <ul className="job-list">
              {pageJobs.map((job) => (
                <JobListItem key={job.id} job={job} block={null} />
              ))}
            </ul>
            {pages > 1 && <JobPages {...paging} bottom />}
          </div>
        )}
      </section>
    </>
  );
}

export const status = {
  tailor: "queued",
  fill: "package_ready",
  review: "awaiting_approval",
  undo: "submitting",
  sent: "submitted",
  declined: "withdrawn",
};

export function Posting({ job, item }) {
  return (
    <>
      <Link href="/jobs" className="back-link">
        ← Browse jobs
      </Link>
      <section className="card sample-detail">
        <div className="role-title">
          <Monogram name={job.company} size="lg" />
          <div>
            <span className="employer">{job.company}</span>
            <h1>{job.title}</h1>
            <p className="muted">
              {job.place} · {job.source}
            </p>
          </div>
          <JobGrade score={job.score} band={job.fit.band} />
        </div>
        <h2>Why this match</h2>
        <p>{job.reason}</p>
        <ul>
          {whyLines(job.why).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <h2>Job description</h2>
        <p>{job.description}</p>
        {job.profileOnly && (
          <p>
            This role uses only Alex’s saved details.{" "}
            <Link href="/settings/send-for-me">Check your sending rule</Link> before preparing it.
          </p>
        )}
        <p className="muted">Sample posting for practice. This isn’t a live opening.</p>
        {item && item.stage !== "declined" ? (
          <Link className="primary" href={"/pipeline/" + job.id}>
            See it in Applications
          </Link>
        ) : (
          <QueueButton jobId={job.id} label={job.title} />
        )}
      </section>
    </>
  );
}
