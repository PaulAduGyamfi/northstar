"use client";

import { useEffect, useState } from "react";
import { apiFetch, isTimeout } from "../../src/client-fetch";
import {
  changeLines,
  checkBadges,
  notClaimedLead,
  pdfBytes,
  ResumeBody,
  sectionHeading,
  sourceWords,
  WORD_MIME,
} from "../../src/resume-preview";

// "Show the resume" for one application request (NS-318 slice 1b, APR-002): the PDF it sends,
// what changed from Paul's resume, and the job's requirements it doesn't claim. Fetched only when
// he asks. The PDF is shown from a blob: URL kept in this component only and revoked when it is
// hidden or the card goes; never a data: URL, storage or the page's URL. Read-only: approving or
// turning it down stays the queue's own buttons.
// `missing` is what to say when no resume is stored for the request: the Queue's words by default,
// or the application page's own (NS-327), where there is nothing to clear.
// Since NS-413 it also shows a badge for each check the resume passed and, under "Where each line
// came from", every line with the lines of Paul's resume it came from. With `jobId` (and no
// `requestId`) it reads the resume a job sends now, for the job's own page.
// Exactly one of the two: a waiting request's resume, or the one a job sends now.
type Target = { requestId: string; jobId?: never } | { jobId: string; requestId?: never };

export function ResumePreview({
  requestId,
  jobId,
  missing = "This application's resume wasn't saved. Choose \"Not this one\" to clear it.",
  frameTitle = "The resume this application sends",
}: Target & {
  missing?: string;
  frameTitle?: string;
}) {
  const [body, setBody] = useState<ResumeBody | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  // The PDF came back but isn't one Northstar can show (it doesn't decode as a PDF).
  const [unreadable, setUnreadable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One blob URL per shown PDF, revoked when it changes or the card unmounts.
  useEffect(() => {
    const bytes = body?.pdfBase64 ? pdfBytes(body.pdfBase64, body.format === "docx") : null;
    setUnreadable(Boolean(body?.pdfBase64) && bytes === null);
    if (bytes === null) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(
      new Blob([bytes], { type: body?.format === "docx" ? WORD_MIME : "application/pdf" }),
    );
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [body]);

  async function show() {
    setError(null);
    try {
      const path =
        jobId !== undefined
          ? `/api/jobs/resume?jobId=${encodeURIComponent(jobId)}`
          : `/api/approvals/resume?requestId=${encodeURIComponent(requestId ?? "")}`;
      const res = await apiFetch(path, { showProgress: true });
      if (res.status === 404) {
        setError(missing);
        return;
      }
      const parsed = res.ok ? ResumeBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError("The resume couldn't be read. Try again.");
        return;
      }
      setBody(parsed.data);
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }

  if (body !== null) {
    return (
      <div className="resume-preview">
        {body.layout === "original" ? (
          <p>Northstar will send the file you uploaded as is.</p>
        ) : body.layout === "edited" ? (
          <p>Northstar changed the wording and checked that the layout stayed the same.</p>
        ) : null}
        {body.layout === "original" || body.layout === "edited" ? (
          <p>
            Check your file for comments and hidden text before you approve. File checks do not
            prove it is free of private content.
          </p>
        ) : null}
        {url !== null && body.format === "docx" ? (
          <a href={url} download="resume.docx">
            Download the Word document for review
          </a>
        ) : url !== null ? (
          <>
            <iframe className="resume-frame" src={url} title={frameTitle} />
            <p>
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open the resume in a new tab
              </a>
            </p>
          </>
        ) : null}
        {/* Only what is true: no file saved, or one that can't be shown. Nothing while the frame
            is being made, so no wrong line flashes first. */}
        {body.pdfBase64 === null ? (
          <p className="muted">
            The resume file for this application isn't saved, so it can't be shown.
          </p>
        ) : unreadable ? (
          <p className="muted">The resume file couldn't be shown. Try again.</p>
        ) : null}
        {checkBadges(body.checks).length > 0 ? (
          <ul className="resume-checks" aria-label="Checks this resume passed">
            {checkBadges(body.checks).map((badge) => (
              <li key={badge} className="badge" data-tone="good">
                {badge}
              </li>
            ))}
          </ul>
        ) : null}
        {!body.layout && (
          <>
            {" "}
            <h3>What changed from your resume</h3>
            <ul>
              {changeLines(body.changes).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <h3>Not on your resume</h3>
            <p>{notClaimedLead(body.notClaimed)}</p>
            {body.notClaimed.length > 0 ? (
              <ul>
                {body.notClaimed.map((req, i) => (
                  // Two requirements can read the same, so the position keeps keys unique.
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
                  <li key={i}>{req}</li>
                ))}
              </ul>
            ) : null}
          </>
        )}
        {body.sections.length > 0 && body.layout !== "original" ? (
          <details className="resume-sources">
            <summary>Where each line came from</summary>
            {body.sections.map((section, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the resume's sections, in order.
              <section key={i}>
                <h4>{sectionHeading(section)}</h4>
                <ul>
                  {section.lines.map((line, j) => {
                    const source = sourceWords(section.kind, line.from);
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the section's lines, in order.
                      <li key={j} className="resume-line">
                        <p>{line.text}</p>
                        <p className="muted">{source.lead}</p>
                        {source.lines.map((from, k) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: its sources, in order.
                          <blockquote key={k} className="muted">
                            {from}
                          </blockquote>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </details>
        ) : null}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setBody(null)}>
            Hide the resume
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        Show the resume
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
