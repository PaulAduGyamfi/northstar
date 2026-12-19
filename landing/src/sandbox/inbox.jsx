import styles from "@web/app/inbox/inbox.module.css";
import { Interviews } from "@web/app/interviews/interview-list";
import { Icon } from "@web/src/icons";
import { JobGrade } from "@web/src/job-grade";
import { SectionNav } from "@web/src/section-nav";
import { Monogram } from "@web/src/ui";
import Link from "next/link";
import { useId, useState } from "react";

const profiles = {
  Figma: "Figma helps teams design, prototype and share products together.",
  Spotify: "Spotify helps listeners discover music and podcasts.",
  Airbnb: "Airbnb connects travelers with hosts offering places to stay and local experiences.",
  Stripe: "Stripe helps businesses accept payments online and in person.",
};

// Match the app's interview endpoints without calling a calendar, website or AI provider.
export function interviewApi(path, init, items, act) {
  const [route, query] = path.split("?");
  const body = init?.body ? JSON.parse(init.body) : {};
  const id = body.detectionId ?? new URLSearchParams(query).get("detectionId");
  const job = items.find((item) => item.id === id && item.stage === "sent");
  const fail = (error, status) => Response.json({ error }, { status });
  if (!job) return fail("not_found", 404);
  if (route === "/api/interviews/decide") {
    if (job.decision) return fail("already_decided", 409);
    if (!["confirmed", "dismissed"].includes(body.decision)) return fail("invalid_decision", 400);
    act(id, "decide", body.decision);
    return Response.json({ ok: true });
  }
  if (job.decision !== "confirmed") return fail("not_confirmed", 409);

  const role = `${job.title} at ${job.company} · ${job.place}. The team is looking for experience in ${job.focus.toLowerCase()}.`;
  const posting = { kind: "posting", label: job.title };
  const brief = {
    company: job.company,
    canSummarize: true,
    hasResume: true,
    leftOut: 0,
    lines: [
      { section: "role", text: role, sources: [posting] },
      { section: "match", text: job.proof, sources: [{ kind: "resume", label: job.focus }] },
      { section: "gap", text: job.question, sources: [posting] },
    ],
  };
  if (route === "/api/interviews/brief") return Response.json(brief);
  if (route === "/api/interviews/brief/refresh") {
    const profile =
      profiles[job.company] || `The team at ${job.company} works on ${job.focus.toLowerCase()}.`;
    brief.lines.push({
      section: "about",
      text: `Sample website excerpt · ${profile}`,
      sources: [{ kind: "site", label: job.company }],
    });
    return Response.json({ site: "read", saved: false, brief });
  }
  if (route === "/api/interviews/brief/summary") {
    return Response.json({
      outcome: "summarized",
      dropped: 0,
      sentences: [
        {
          text: `For your ${job.company} interview, prepare a story about ${job.focus.toLowerCase()}.`,
          from: [role, job.question],
        },
      ],
    });
  }
  return fail("not_found", 404);
}

function invitation(job) {
  const time = new Date(job.sentAt || Date.now());
  time.setDate(time.getDate() + 3);
  if (time.getDay() === 6) time.setDate(time.getDate() + 2);
  if (time.getDay() === 0) time.setDate(time.getDate() + 1);
  time.setHours(10, 0, 0, 0);
  return {
    detectionId: job.id,
    applicationId: job.id,
    jobTitle: job.title,
    company: job.company,
    format: "phone_screen",
    start: time.toISOString(),
    end: new Date(time.getTime() + 30 * 60_000).toISOString(),
    interviewerCount: 1,
    decision: job.decision ?? null,
    fit: { score: job.score, band: job.fit.band },
  };
}

function Thread({ job, act }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState(
    job.draft ||
      `Thanks for reaching out! That time works well for me. I’d love to share my experience with ${job.focus.toLowerCase()} and hear more about the team at ${job.company}.`,
  );
  const when = new Date(invitation(job).start).toLocaleString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <section className={`card ${styles.section}`}>
      <div className={styles.heading}>
        <Monogram name={job.company} />
        <h2>
          <Link className={styles.job} href={`/pipeline/${job.id}`}>
            <span className={styles.company}>{job.company}</span>
            <span className="link-arrow">{job.title}</span>
          </Link>
        </h2>
      </div>
      <p className={styles.status}>
        <JobGrade score={job.score} band={job.fit.band} />
        <span className="badge" data-tone="info">
          Sent
        </span>
        <span className="muted">
          Started by Northstar · {job.automatic ? "approved by your rule" : "you approved"}
        </span>
      </p>
      <div className={styles.rows}>
        <div className={styles.row}>
          <div className={styles.message}>
            <strong>They want to interview you</strong>
            <span className={`muted ${styles.metadata}`}>
              {when}
              {job.draft && " · Draft saved"}
            </span>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className="secondary"
              aria-controls={id}
              aria-expanded={open}
              onClick={() => {
                if (!open) act(job.id, "read");
                setOpen(!open);
              }}
            >
              {open ? "Hide message" : "Open message"}
            </button>
            <Link className={styles.gmail} href="/interviews">
              View interviews
            </Link>
          </div>
        </div>
        <div id={id} hidden={!open}>
          <div className="application-answer">
            <p>
              “Thanks for applying to {job.company}! We’d love to hear about your work on{" "}
              {job.focus.toLowerCase()}. Could we talk for 30 minutes on {when}?”
            </p>
            <label htmlFor={id + "-reply"}>Reply draft</label>
            <textarea
              id={id + "-reply"}
              rows={4}
              maxLength={2000}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
            />
            <button
              type="button"
              className="primary"
              disabled={!reply.trim() || reply === job.draft}
              onClick={() => act(job.id, "draft", reply)}
            >
              Save draft
            </button>
            <span role="status" className="muted">
              {reply === job.draft && job.draft
                ? "Saved in this demo. Nothing was sent."
                : "In Northstar, you send your final reply in Gmail. This draft stays in the demo."}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Inbox({ items, act, interviews }) {
  const sent = items.filter((job) => job.stage === "sent").sort((a, b) => b.sentAt - a.sentAt);
  return (
    <>
      <SectionNav current={interviews ? "/interviews" : "/inbox"} />
      <div className={styles.inbox}>
        <div className={`card ${styles.intro}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name={interviews ? "calendar" : "inbox"} />
            </span>
            <h1>{interviews ? "Interviews" : "Inbox"}</h1>
          </div>
          {!sent.length ? (
            <p>
              After you send a sample application, a recruiter reply and interview invite appear
              here.{" "}
              <Link href={items.length ? "/pipeline" : "/jobs"}>
                {items.length ? "See your applications" : "Browse jobs"}
              </Link>
            </p>
          ) : (
            <p className="muted">
              {interviews
                ? "Confirm an invite to see your interview brief. This doesn’t RSVP. Website excerpts and summaries use sample data."
                : "Your replies from recruiters, grouped by job. Open a sample message to try drafting a reply."}
            </p>
          )}
        </div>
        {sent.length > 0 &&
          (interviews ? (
            <Interviews items={sent.map(invitation)} />
          ) : (
            sent.map((job) => <Thread key={job.id} job={job} act={act} />)
          ))}
      </div>
    </>
  );
}
