import panel from "@web/app/approvals/package-answers.module.css";
import { ResumePreview } from "@web/app/approvals/resume-preview";
import { undoTime } from "@web/src/approvals";
import { Icon } from "@web/src/icons";
import { JobGrade } from "@web/src/job-grade";
import { Monogram } from "@web/src/ui";
import Link from "next/link";
import { useId, useState } from "react";
import { jobs } from "../examples.js";
import styles from "./review.module.css";

// Only the selected role and the fixed sample profile contribute to this document.
// Editing an answer never changes the resume, including after a simulated send.
export function resumeBody(item) {
  const selected = item.profileOnly
    ? jobs
    : [item, ...jobs.filter((job) => job.focus !== item.focus)].slice(0, 3);
  const lines = selected.map((job) => {
    const text = job.resume.join("");
    return { text, from: [text] };
  });
  return {
    pdfBase64: null,
    changes: {
      linesUsed: lines.length,
      linesInResume: jobs.length,
      addedSkills: [],
      projects: false,
    },
    notClaimed: [],
    sections: [{ kind: "role", title: "Product Designer", employer: "Studio North", lines }],
    checks: { onePage: null, fromYourResume: true, factsUnchanged: true, reworded: false },
  };
}

function SampleResume({ item }) {
  const section = resumeBody(item).sections[0];
  return (
    <div className={styles.resume}>
      <ResumePreview
        requestId={item.id}
        jobTitle={item.title}
        sameResume={item.stage === "sent" ? true : undefined}
      />
      <section className={styles.paper} aria-label="Sample resume">
        <span className="muted">Sample resume · {item.profileOnly ? "Original" : item.focus}</span>
        <h3>Alex Morgan</h3>
        <strong>
          {section.title} at {section.employer}
        </strong>
        <ul>
          {section.lines.map(({ text }) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function Materials({ item, act, readOnly = false, onEditing }) {
  return (
    <>
      <SampleResume key={item.id} item={item} />
      <Answers
        key={item.id + "-answers"}
        item={item}
        act={act}
        editable={!readOnly && item.stage === "review"}
        onEditing={onEditing}
      />
    </>
  );
}

// Move focus into the editor only after the visitor chooses Edit.
function focusEditor(field) {
  field?.focus();
}

function Answers({ item, act, editable, onEditing }) {
  const [shown, setShown] = useState(false);
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(false);
  const question = "Why do you want to work at " + item.company + "?";
  function edit(text) {
    setDraft(text);
    onEditing?.(text !== null);
  }
  function save(event) {
    event.preventDefault();
    if (!editable || !draft.trim()) return;
    act(item.id, "edit", draft.trim());
    setSaved(true);
    edit(null);
  }
  return (
    <>
      {!shown ? (
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setShown(true)}>
            Show the answers
          </button>
        </div>
      ) : editable && draft !== null ? (
        <form className={panel.panel} onSubmit={save}>
          <h3 className={panel.title}>Edit answers</h3>
          <p className={panel.note}>Try a sample answer. Leave personal details out of the demo.</p>
          <label className={panel.editor}>
            {question}
            <textarea
              className="field"
              rows={4}
              required
              maxLength={1000}
              ref={focusEditor}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <div className={panel.footer}>
            <div className="preview-actions">
              <button type="submit" className="secondary" disabled={!draft.trim()}>
                Save the edit
              </button>
              <button type="button" className="secondary" onClick={() => edit(null)}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      ) : (
        <section className={panel.panel} aria-label="Application answers">
          <div className={panel.bar}>
            <h3 className={panel.title}>
              Answers <span>1</span>
            </h3>
            <div className="preview-actions">
              <button type="button" className="secondary" onClick={() => setShown(false)}>
                Hide the answers
              </button>
              {editable && (
                <button type="button" className="secondary" onClick={() => edit(item.answer)}>
                  Edit
                </button>
              )}
            </div>
          </div>
          {saved && (
            <p className={panel.note} role="status">
              Your edit is saved in this demo.
            </p>
          )}
          <dl className={panel.list}>
            <div>
              <dt>{question}</dt>
              <dd className={panel.value}>{item.answer}</dd>
            </div>
          </dl>
        </section>
      )}
    </>
  );
}

function Decision({ item, act, now, paused }) {
  const [editing, setEditing] = useState(false);
  const titleId = useId();
  const remaining = Math.min(10, Math.max(0, Math.ceil((item.until - now) / 1000)));
  return (
    <section className="decision-card" aria-labelledby={titleId}>
      <div className="decision-head">
        <Monogram name={item.company} />
        <div>
          <p className="muted decision-wait">
            {item.stage === "review"
              ? "Waiting for your OK"
              : item.automatic
                ? "Approved by your rule"
                : "Approved"}
          </p>
          <h2>Application</h2>
        </div>
        <JobGrade score={item.score} band={item.score >= 80 ? "queue" : "suggest"} />
      </div>
      <p className="who-for" id={titleId}>
        For {item.title} at {item.company}
      </p>
      {item.stage === "review" ? (
        <>
          <p className="approve-means">
            Check the resume and edit the answer before you approve. This demo never contacts an
            employer.
          </p>
          <Materials item={item} act={act} onEditing={setEditing} />
          <div className="decision-actions">
            <button
              className="primary"
              type="button"
              disabled={editing || paused}
              onClick={() => act(item.id, "approve")}
            >
              <Icon name="check" /> Approve
            </button>
            <button
              className="secondary"
              type="button"
              disabled={editing}
              onClick={() => act(item.id, "decline")}
            >
              Not this one
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="approve-means" role="status">
            When this ten-second demo timer ends, a sample reply will appear in your inbox.
          </p>
          <button
            type="button"
            className="secondary"
            aria-label="Undo approval"
            disabled={!remaining}
            onClick={() => act(item.id, "undo")}
          >
            Undo approval <span role="timer">{undoTime(remaining)}</span>
          </button>
        </>
      )}
    </section>
  );
}

export function Review({ items, act, now, paused }) {
  const pending = items.filter((item) => item.stage === "review");
  const decisions = items.filter((item) => item.stage === "review" || item.stage === "undo");
  const preparing = items.some((item) => item.stage === "tailor" || item.stage === "fill");
  // The pre-existing Stripe sample is never a result of the visitor’s decision.
  const latest = items
    .filter((item) => !item.seeded && (item.stage === "sent" || item.stage === "declined"))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const sent = latest?.stage === "sent";
  const declined = latest?.stage === "declined";
  return (
    <div className="queue-page">
      <div className="page-title">
        <h1>Review</h1>
      </div>
      {pending.length > 0 && (
        <>
          <div className="page-title">
            <h2>Approvals</h2>
            <span className="badge" data-tone="info">
              {pending.length} waiting
            </span>
          </div>
          <p className="muted">
            You have ten seconds to undo in the demo. Northstar normally gives you two minutes.
          </p>
        </>
      )}
      {decisions.map((item) => (
        <Decision paused={paused} key={item.id} item={item} act={act} now={now} />
      ))}
      {!decisions.length && (
        <section className="decision-card">
          <h2 role="status">
            {preparing
              ? "Preparing your application…"
              : sent
                ? "Demo application sent"
                : declined
                  ? "You passed on this application"
                  : "No approvals pending"}
          </h2>
          <p className="muted">
            {preparing
              ? "Your application will appear here when it’s ready to review."
              : sent
                ? `See the sample reply from ${latest.company} in your inbox. No one was contacted.`
                : declined
                  ? `You can prepare the ${latest.company} application again from Jobs.`
                  : "Choose a job and prepare an application to review it here."}
          </p>
          <Link className="primary" href={preparing ? "/pipeline" : sent ? "/inbox" : "/jobs"}>
            {preparing ? "See progress" : sent ? "Open Inbox" : "Find jobs"}
          </Link>
        </section>
      )}
    </div>
  );
}
