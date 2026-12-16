"use client";

import { Eye, EyeOff, Maximize, Minimize } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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
import { ResumeChoices } from "./resume-choices";
import styles from "./resume-preview.module.css";

// The application receipt can confirm whether the approved file was the one sent.
// Before submission there is no receipt. A null comparison is an unverified copy.
type Target =
  | { requestId: string; jobId?: never; sameResume?: boolean | null; onApplicationPage?: never }
  | { jobId: string; requestId?: never; sameResume?: never; onApplicationPage?: boolean };

function thumbnailLabel(jobId: string | undefined, sameResume: boolean | null | undefined) {
  if (jobId !== undefined) return "Your resume for this job";
  if (sameResume === undefined) return "Resume for review";
  return sameResume ? "The resume we sent" : "The approved resume";
}

// A decorative page uses only the title already present on the screen. Reading
// a file or personal details for the miniature would defeat on-demand access.
function ResumeThumbnail({ title, open }: { title: string; open: boolean }) {
  const Icon = open ? Minimize : Maximize;
  return (
    <span className={styles.thumbnail} aria-hidden="true">
      <span className={styles.paper}>
        <span className={styles.heading}>Resume</span>
        <span className={styles.subject}>{title}</span>
        <svg viewBox="0 0 84 92" fill="none" aria-hidden="true">
          <path d="M0 1H84" stroke="var(--line)" />
          <rect y="6" width="84" height="19" rx="4" fill="var(--nav-active)" />
          <g strokeLinecap="round">
            <path
              d="M4 10H80M4 15.5H80M4 21H63"
              stroke="var(--iris)"
              opacity=".4"
              strokeWidth="1.8"
            />
            <path d="M1 32H27M1 71H24" stroke="var(--muted)" opacity=".65" strokeWidth="2" />
            <path
              d="M1 38H83M1 44H80M1 50H73M1 56H83M1 62H58M1 77H83M1 83H78M1 89H66"
              stroke="var(--muted)"
              opacity=".28"
              strokeWidth="1.6"
            />
          </g>
        </svg>
      </span>
      <span className={styles.expand}>
        <Icon aria-hidden="true" />
      </span>
    </span>
  );
}

export function ResumePreview({
  requestId,
  jobId,
  jobTitle,
  sameResume,
  onApplicationPage,
  missing = "This application's resume wasn't saved. Choose \"Not this one\" to clear it.",
}: Target & {
  jobTitle: string | null | undefined;
  missing?: string;
}) {
  const [changed, setChanged] = useState(false);
  const [body, setBody] = useState<ResumeBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const title = jobTitle?.trim() ?? "";
  const label = onApplicationPage
    ? "Current resume for this job"
    : thumbnailLabel(jobId, sameResume);
  const open = body !== null;

  function hide() {
    setBody(null);
    trigger.current?.focus();
  }

  async function show() {
    if (loading) return;
    setLoading(true);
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
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="preview-actions">
        <button
          type="button"
          ref={trigger}
          className={styles.card}
          aria-expanded={open}
          aria-controls={id}
          aria-disabled={loading || undefined}
          aria-labelledby={`${id}-action`}
          aria-describedby={`${id}-title`}
          onClick={open ? hide : show}
        >
          <ResumeThumbnail title={title} open={open} />
          <span className={styles.details}>
            <span id={`${id}-title`} className={styles.description}>
              <span className={styles.label}>{label}</span>
              {title && <strong className={styles.role}>{title}</strong>}
            </span>
            <span id={`${id}-action`} className={styles.action}>
              {open ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              {open ? "Hide the resume" : loading ? "Opening…" : "Open the resume"}
            </span>
          </span>
        </button>
        {error ? <span role="status">{error}</span> : null}
      </div>
      <div id={id} hidden={!open}>
        {open && requestId && sameResume === undefined && body.jobId && (
          <>
            <ResumeChoices jobId={body.jobId} onSaved={() => setChanged(true)} />
            {changed && (
              <p role="alert">
                This request still sends the file below. To use your new choices, decline it and
                prepare the job again. <a href={`/jobs/${body.jobId}`}>Review job</a>
              </p>
            )}
          </>
        )}
        {open && (
          <ResumeDocument
            body={body}
            frameTitle={label}
            beforeApproval={!onApplicationPage && sameResume === undefined}
            onHide={hide}
          />
        )}
      </div>
    </>
  );
}

// Keep each blob URL local to the open document and revoke it on hide or unmount.
function ResumeDocument({
  body,
  frameTitle,
  beforeApproval,
  onHide,
}: {
  body: ResumeBody;
  frameTitle: string;
  beforeApproval: boolean;
  onHide: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  // The PDF came back but isn't one Northstar can show (it doesn't decode as a PDF).
  const [unreadable, setUnreadable] = useState(false);

  // One blob URL per shown PDF, revoked when it changes or the card unmounts.
  useEffect(() => {
    const bytes = body.pdfBase64 ? pdfBytes(body.pdfBase64, body.format === "docx") : null;
    setUnreadable(Boolean(body.pdfBase64) && bytes === null);
    if (bytes === null) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(
      new Blob([bytes], { type: body.format === "docx" ? WORD_MIME : "application/pdf" }),
    );
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [body]);

  return (
    <div className="resume-preview">
      {body.layout === "original" ? (
        <p>
          {beforeApproval
            ? "Northstar will send the file you uploaded as is."
            : "This is the file you uploaded, with no changes."}
        </p>
      ) : body.layout === "edited" ? (
        <p>Northstar changed the wording and checked that the layout stayed the same.</p>
      ) : null}
      {body.layout === "original" || body.layout === "edited" ? (
        <p>
          {beforeApproval && "Check your file for comments and hidden text before you approve. "}
          File checks do not prove it is free of private content.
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
        <button type="button" className="secondary" onClick={onHide}>
          Hide the resume
        </button>
      </div>
    </div>
  );
}
