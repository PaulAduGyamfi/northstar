import { ProgressBar } from "@web/app/progress-bar";
import { ApplicationProgress } from "@web/src/application-progress";
import { ApplicationRow } from "@web/src/application-row";
import { JobGrade } from "@web/src/job-grade";
import { stepLabel } from "@web/src/progress";
import { Monogram } from "@web/src/ui";
import { Star } from "lucide-react";
import { useState } from "react";
import { status } from "./jobs";
import Link from "./navigation";
import { Materials } from "./review";
import { act } from "./state";

function application(item) {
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

const filters = {
  All: () => true,
  Preparing: (j) => j.stage === "tailor" || j.stage === "fill",
  Review: (j) => j.stage === "review" || j.stage === "undo",
  Sent: (j) => j.stage === "sent",
};

export function Pipeline({ items, now, activity = false }) {
  const [filter, setFilter] = useState("All");
  const unread = items.filter((i) => i.stage === "sent" && !i.read).length;
  const rows = items.filter(filters[filter]).sort((a, b) => Number(b.star) - Number(a.star));
  return (
    <>
      <div className="page-title">
        <h1>{activity ? "Activity" : "Applications"}</h1>
        {activity ? (
          <Link href="/career-dna" className="secondary">
            Career DNA
          </Link>
        ) : (
          <Link href="/jobs" className="secondary">
            Browse jobs
          </Link>
        )}
      </div>
      {activity && (
        <section className="card profile-summary">
          <h2>Welcome back, Alex</h2>
          <p>
            {items.filter((i) => i.stage === "review").length} waiting for review · {unread} unread
            recruiter {unread === 1 ? "reply" : "replies"}
          </p>
          <div className="sample-actions">
            <Link href="/approvals">Go to Review</Link>
            <Link href="/inbox">Open Inbox</Link>
            <Link href="/grow">Growth plan</Link>
            <Link href="/settings/send-for-me">Sending rules</Link>
          </div>
        </section>
      )}
      <section className="card sample-list">
        {activity ? (
          <h2>Recent activity</h2>
        ) : (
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
        )}
        {!rows.length ? (
          <p className="muted">
            No applications here yet. <Link href="/jobs">Browse jobs</Link>
          </p>
        ) : (
          rows.map((item) => (
            <div className="sample-line" key={item.id}>
              <Link href={"/pipeline/" + item.id}>
                <ApplicationRow app={application(item)} now={now} />
              </Link>
              {filters.Preparing(item) && (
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
