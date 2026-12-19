import { ProgressBar } from "@web/app/progress-bar";
import { rowPill } from "@web/src/activity-feed";
import { ApplicationProgress } from "@web/src/application-progress";
import { ApplicationRow } from "@web/src/application-row";
import {
  liveLegend,
  liveMarks,
  liveRows,
  liveTone,
  MARKS_LINE,
  workingCount,
} from "@web/src/applications";
import { JobGrade } from "@web/src/job-grade";
import { MotionSurface } from "@web/src/motion-surface";
import { stepLabel } from "@web/src/progress";
import { Monogram } from "@web/src/ui";
import { Star } from "lucide-react";
import { useState } from "react";
import { status } from "./jobs";
import Link from "./navigation";
import { Materials } from "./review";
import { act } from "./state";

export function application(item) {
  const step = {
    tailor: "tailoring",
    fill: "filling",
    review: "waiting",
    undo: "sending",
    sent: "sent",
    declined: "closed",
  }[item.stage];
  const updatedAt = new Date(item.updatedAt).toISOString();
  return {
    applicationId: item.id,
    company: item.company,
    jobTitle: item.title,
    fitScore: item.score,
    fitBand: item.fit.band,
    updatedAt,
    status: status[item.stage],
    progress: { step, stepStartedAt: updatedAt, needs: null },
  };
}

// Match the Live view linked from Activity without polling a real application account.
function LiveProgress({ apps }) {
  const marks = liveMarks(apps);
  const legend = liveLegend(liveRows(apps));
  return (
    <MotionSurface as="div" className="live-stage sample-live">
      <div className="live-cluster" data-count={marks.length}>
        <div className="live-centre" aria-live="polite">
          <strong className="live-total">{workingCount(apps)}</strong>
          <span className="live-label">Active</span>
        </div>
        {marks.map(({ application: app, slot, tone }) => {
          const label = `${app.company} · ${rowPill(app).words}`;
          return (
            <Link
              key={app.applicationId}
              href={`/pipeline/${app.applicationId}`}
              className="live-mark"
              data-slot={slot}
              data-tone={tone}
              title={label}
              aria-label={label}
            >
              <span className="live-mark-letter" aria-hidden="true">
                <Monogram name={app.company} />
              </span>
              <JobGrade compact score={app.fitScore} band={app.fitBand} />
            </Link>
          );
        })}
      </div>
      <div className="live-summary">
        <ul className="live-key" aria-label="Application counts by status">
          {legend.map(({ tone, label, count }) => (
            <li key={tone}>
              <span className="live-dot-key" data-tone={tone} aria-hidden="true" />
              <span className="live-status">{label}</span>
              <strong>{count}</strong>
            </li>
          ))}
        </ul>
        {marks.length > 0 && <p>{MARKS_LINE}</p>}
      </div>
    </MotionSurface>
  );
}

const filters = {
  Live: (j) => liveTone(application(j)) !== null,
  All: () => true,
  Preparing: (j) => ["tailor", "fill", "undo"].includes(j.stage),
  Review: (j) => j.stage === "review",
  Sent: (j) => j.stage === "sent",
};

export function Pipeline({ items, now, lane, live }) {
  const [filter, setFilter] = useState(
    live ? "Live" : lane === "sent" ? "Sent" : lane === "queue" ? "Preparing" : "All",
  );
  const rows = items.filter(filters[filter]).sort((a, b) => Number(b.star) - Number(a.star));
  return (
    <>
      <div className="page-title">
        <h1>Applications</h1>
        <Link href="/jobs" className="secondary">
          Browse jobs
        </Link>
      </div>
      {filter === "Live" && <LiveProgress apps={items.map(application)} />}
      <section className="card sample-list">
        <div className="sample-filter">
          {Object.keys(filters).map((option) => (
            <button
              type="button"
              key={option}
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {option}
            </button>
          ))}
        </div>
        {!rows.length ? (
          <p className="muted">
            {filter === "Live" ? "No active or waiting applications." : "No applications here yet."}{" "}
            <Link href="/jobs">Browse jobs</Link>
          </p>
        ) : (
          rows.map((item) => (
            <div className="sample-line" key={item.id}>
              <Link href={"/pipeline/" + item.id}>
                <ApplicationRow app={application(item)} now={now} />
              </Link>
              {(item.stage === "tailor" || item.stage === "fill") && (
                <button
                  type="button"
                  className="sample-star"
                  aria-pressed={item.star}
                  aria-label={"Prioritize " + item.company}
                  onClick={() => act(item.id, "star")}
                >
                  <Star size={19} fill={item.star ? "currentColor" : "none"} />
                </button>
              )}
            </div>
          ))
        )}
      </section>
    </>
  );
}

export function Application({ item, now }) {
  const app = application(item);
  const { stage, id } = item;
  const busy = stage === "tailor" || stage === "fill";
  return (
    <>
      <Link href="/pipeline" className="back-link">
        ← All applications
      </Link>
      <section className="card sample-detail">
        <div className="role-title">
          <Monogram name={item.company} size="lg" />
          <div>
            <span className="employer">{item.company}</span>
            <h1>{item.title}</h1>
            <Link href={"/jobs/" + id}>See the job</Link>
          </div>
          <JobGrade score={item.score} band={item.fit.band} />
        </div>
        <ApplicationProgress app={app} />
        <div className="stage-note" role="status">
          {busy && (
            <>
              <h2>{stepLabel(app.progress)}</h2>
              <ProgressBar progress={app.progress} />
              <p>
                {item.profileOnly
                  ? "Using Alex’s original resume and saved answer."
                  : stage === "tailor"
                    ? "Highlighting Alex’s experience in " + item.focus.toLowerCase() + "."
                    : "Adding saved answers to the sample application."}
              </p>
            </>
          )}
          {stage === "review" && (
            <>
              <h2>Ready for your review</h2>
              <p>Check the resume and answers before you decide.</p>
              <Link className="primary" href={"/approvals/" + id}>
                Review application
              </Link>
            </>
          )}
          {stage === "undo" && (
            <>
              {item.automatic && (
                <p>
                  Automatic approval using only Alex’s saved details.{" "}
                  <Link href="/settings/send-for-me">Sending rules</Link>
                </p>
              )}
              <p>Simulated send in {Math.ceil((item.until - now) / 1000)} seconds.</p>
              <button type="button" className="secondary" onClick={() => act(id, "undo")}>
                Undo approval
              </button>
            </>
          )}
          {stage === "sent" && (
            <>
              <h2>Sample application sent</h2>
              <p>
                Practice reading a recruiter reply and confirming an interview for this role. No one
                was contacted.
              </p>
              <Link className="primary" href="/inbox">
                Open Inbox
              </Link>
            </>
          )}
          {stage === "declined" && (
            <>
              <h2>You passed on this application</h2>
              <Link href={"/jobs/" + id}>Prepare it again</Link>
            </>
          )}
        </div>
        {["review", "sent", "undo"].includes(stage) && (
          <Materials key={stage} item={item} act={act} readOnly />
        )}
      </section>
    </>
  );
}
