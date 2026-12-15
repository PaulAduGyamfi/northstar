import {
  approvedLine,
  confirmationLead,
  NO_ANSWERS,
  resumeWarning,
  type SentBody,
  sentLine,
} from "../../../src/sent";
import { ResumePreview } from "../../approvals/resume-preview";

// "What was sent" on an application's page (NS-327 slice 2, APPLY-008): when and where it went,
// whose OK it went out on, what the job site said back, the answers as typed and the resume behind
// "Open the resume". The employer's words come from the API as plain text and are shown as text.
export function WhatWasSent({
  body,
  now,
  jobTitle,
}: {
  body: SentBody;
  now: Date;
  jobTitle: string | null;
}) {
  const warning = resumeWarning(body);
  return (
    <section className="sent" id="what-was-sent">
      <h2>What was sent</h2>
      <h3 className="visually-hidden">Your resume</h3>
      {warning ? <p className="sent-warning">{warning}</p> : null}
      <ResumePreview
        key={body.requestId}
        requestId={body.requestId}
        missing="The resume file for this application isn't saved, so it can't be shown."
        jobTitle={jobTitle}
        sameResume={body.sameResume}
      />
      <h3 className="visually-hidden">Submission details</h3>
      <p>{sentLine(body, now)}</p>
      <p>{approvedLine(body)}</p>
      <p>{confirmationLead(body)}</p>
      {body.confirmation !== null ? (
        <blockquote className="sent-confirmation">{body.confirmation}</blockquote>
      ) : null}
      <h3>Your answers</h3>
      {body.answers.length === 0 ? (
        <p className="muted">{NO_ANSWERS}</p>
      ) : (
        <dl className="sent-answers">
          {body.answers.map((a, i) => (
            // Two questions can read the same, so the position keeps keys unique.
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
            <div key={i}>
              <dt>{a.label}</dt>
              <dd>{a.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
