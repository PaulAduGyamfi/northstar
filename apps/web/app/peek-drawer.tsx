"use client";

import { ArrowUpRight, ChevronRight, Maximize2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MISSING_ANSWERS_HEADING, missingAnswerRows } from "../src/answers";
import { ApplicationHistory } from "../src/application-history";
import { ApplicationProgress } from "../src/application-progress";
import {
  blockerHeading,
  blockerLines,
  isTemporaryHold,
  retryInWords,
} from "../src/auto-submit-blockers";
import { leadLine, stepLines } from "../src/browser-saw";
import { Unreadable } from "../src/cant-reach";
import { apiFetch } from "../src/client-fetch";
import { letterLine } from "../src/dead-letters";
import { stopReasonSummary } from "../src/handoffs";
import { JobGrade } from "../src/job-grade";
import { LoadingWire } from "../src/loading-wire";
import { asksQuestions, nextAfterSent, peekActions } from "../src/peek";
import {
  type ApplicationView,
  type OpenFailureView,
  TimelineBody,
  type TimelineView,
} from "../src/pipeline";
import { progressLine } from "../src/progress";
import {
  blockedFieldWords,
  QuestionsBody,
  questionPlace,
  type WaitingQuestion,
} from "../src/typed-answer";
import { Monogram } from "../src/ui";
import { TypedAnswerForm } from "./pipeline/[id]/answers/typed-answer-form";

// The peek drawer (NS-366, issue 746): one application in a sheet that slides up from the bottom.
// A native modal <dialog>, so focus stays inside, Escape closes it and the page behind is inert.
// It reads the application's own timeline (GET /applications/timeline) and, when it stopped at
// questions, those questions (GET /applications/questions), and offers only actions the app
// already has (src/peek.ts). Nothing here approves or sends.

type Loaded =
  | { kind: "loading" }
  | { kind: "unreadable" }
  | {
      kind: "ok";
      application: ApplicationView;
      turnedDown: boolean;
      items: TimelineView[];
      postingUrl: string | null;
      questions: WaitingQuestion[] | null;
      settings: { field: string; reason: string }[];
      blockedFields: { fieldName: string; question: string; reason: string }[];
      openFailures: OpenFailureView[];
    };

// A backdrop hit is reported on the dialog itself. Check both ends of the
// gesture so selecting text or dragging a scrollbar can never dismiss the sheet.
function outside(event: React.PointerEvent<HTMLDialogElement>): boolean {
  if (event.currentTarget !== event.target) return false;
  const rect = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export function PeekDrawer({
  applicationId,
  onClose,
}: {
  applicationId: string | null;
  onClose: () => void;
}) {
  const backdropPointer = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  // Time words are worked out in the browser only.
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (applicationId === null) {
      if (box.open) box.close();
      return;
    }
    if (!box.open) box.showModal();
    setNow(Date.now());
    setLoaded({ kind: "loading" });
    let current = true;
    let timer: number | undefined;
    void load(applicationId).then((result) => {
      if (!current) return;
      setLoaded(result);
      // Refresh once after a projected pass. Never poll over an answer form
      // or discard the existing snapshot on a failed background read.
      if (result.kind !== "ok" || !result.application.pickup || result.questions?.length) return;
      const delay = Date.parse(result.application.pickup.at) - Date.now();
      if (delay <= 0) return;
      timer = window.setTimeout(async () => {
        const update = await load(applicationId);
        if (current && update.kind === "ok") {
          setLoaded(update);
          setNow(Date.now());
        }
      }, delay + 1500);
    });
    return () => {
      window.clearTimeout(timer);
      current = false;
    };
  }, [applicationId]);

  const titleId = "peek-title";
  return (
    <dialog
      ref={dialog}
      className="peek"
      aria-labelledby={titleId}
      onPointerDown={(event) => {
        backdropPointer.current = event.button === 0 && outside(event) ? event.pointerId : null;
      }}
      onPointerUp={(event) => {
        if (event.pointerId === backdropPointer.current && outside(event))
          event.currentTarget.close();
        backdropPointer.current = null;
      }}
      onClose={onClose}
    >
      <div className="peek-sheet">
        <div className="peek-toolbar">
          <button
            type="button"
            aria-label="Close"
            className="peek-close"
            onClick={() => dialog.current?.close()}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </div>
        {loaded.kind === "loading" ? (
          <div id={titleId}>
            <span className="visually-hidden">Loading this application…</span>
            <LoadingWire />
          </div>
        ) : loaded.kind === "unreadable" ? (
          <div id={titleId}>
            <Unreadable what="This application" />
          </div>
        ) : (
          <PeekBody
            loaded={loaded}
            titleId={titleId}
            now={now}
            close={() => dialog.current?.close()}
          />
        )}
      </div>
    </dialog>
  );
}

function PeekBody({
  loaded,
  titleId,
  now,
  close,
}: {
  loaded: Extract<Loaded, { kind: "ok" }>;
  titleId: string;
  now: number | null;
  // Closes the drawer: an action may lead to a place on the same page (Finish it yourself).
  close: () => void;
}) {
  const {
    application: app,
    items,
    postingUrl,
    questions,
    settings,
    blockedFields,
    openFailures,
  } = loaded;
  const actions = peekActions(app, postingUrl);
  const fullPage = `/pipeline/${encodeURIComponent(app.applicationId)}`;
  const next = nextAfterSent(app);
  const needsLine = app.progress?.step === "needs_you" ? progressLine(app.progress) : null;
  const prepBlocker =
    !app.pickup && (app.progress?.step === "not_started" || app.progress?.step === "not_running")
      ? progressLine(app.progress)
      : null;
  const blocker = app.status === "awaiting_approval" ? app.blocker : undefined;
  const retryLine = blocker ? retryInWords(blocker.retryAt, now) : null;
  const missingSettings = missingAnswerRows(settings);
  const stopSteps =
    app.status === "needs_human" && app.stop?.steps
      ? stepLines(app.stop.reason, app.stop.steps)
      : [];
  return (
    <>
      <div className="application-overview">
        <header className="peek-header">
          <Monogram name={app.company ?? app.jobTitle ?? ""} size="lg" />
          <div>
            <h2 id={titleId}>{app.jobTitle ?? "Untitled job"}</h2>
            <p>{app.company ?? "Unknown company"}</p>
          </div>
        </header>
        <div className="application-fit">
          <JobGrade expanded score={app.fitScore} band={app.fitBand} />
        </div>
        <ApplicationProgress app={app} hideSteps={loaded.turnedDown} />
      </div>
      <div className="peek-content">
        <div className="peek-main">
          {next ? <p className="m-0 text-sub text-muted">{next}</p> : null}
          {app.pickup ? (
            <p className="m-0 text-sub text-muted">
              {app.status === "awaiting_approval"
                ? "Approved. Northstar will check whether it can send your application."
                : "Northstar will check whether it can start preparing your application."}
            </p>
          ) : null}
          {openFailures.length > 0 ? (
            <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
              <h3 className="m-0 text-sub font-semibold text-needs">Why this stopped</h3>
              {openFailures.map((failure) => {
                const line = letterLine(failure);
                return (
                  <p key={failure.deadLetterId} className="m-0 text-sub text-ink">
                    <strong>{line.what}.</strong> {line.why}
                  </p>
                );
              })}
              <Link href="/health#needs-your-attention" className="link-arrow" onClick={close}>
                Retry or clear it on Status
              </Link>
            </section>
          ) : null}

          {blocker && !app.pickup ? (
            <section
              className={
                isTemporaryHold(blocker)
                  ? "flex flex-col gap-2 rounded-(--radius-card) border border-hairline bg-surface p-4"
                  : "needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4"
              }
            >
              <h3
                className={
                  isTemporaryHold(blocker)
                    ? "m-0 text-sub font-semibold text-ink"
                    : "m-0 text-sub font-semibold text-needs"
                }
              >
                {blockerHeading(blocker)}
              </h3>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sub text-ink">
                {blockerLines(blocker).map((line) => (
                  <li key={line.code}>
                    {line.text}
                    {line.link ? (
                      <>
                        {" "}
                        <Link href={line.link.href} onClick={close}>
                          {line.link.label}
                        </Link>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
              {retryLine ? <p className="m-0 text-meta text-muted">{retryLine}</p> : null}
            </section>
          ) : null}

          {prepBlocker ? (
            <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
              <h3 className="m-0 text-sub font-semibold text-needs">Why this hasn't started</h3>
              <p className="m-0 text-sub text-ink">{prepBlocker}</p>
            </section>
          ) : null}

          {app.status === "withdrawn" && app.skipReason === "captcha" ? (
            <section className="flex flex-col gap-2 rounded-(--radius-card) border border-hairline bg-surface p-4">
              <h3 className="m-0 text-sub font-semibold text-ink">Skipped because of a CAPTCHA</h3>
              <p className="m-0 text-sub text-muted">
                Northstar skipped this application because the job site asked for a CAPTCHA.
              </p>
            </section>
          ) : null}

          {app.status === "needs_human" && app.stop ? (
            <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
              <h3 className="m-0 text-sub font-semibold text-needs">
                {stopReasonSummary(app.stop.reason, app.stop.steps)}
              </h3>
              <p className="m-0 text-sub text-ink">{leadLine(app.stop.reason, app.stop.pressed)}</p>
              {stopSteps.length > 0 ? (
                <ol className="m-0 flex flex-col gap-1 pl-5 text-sub text-ink">
                  {stopSteps.map((line, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed order from server trace
                    <li key={i}>{line}</li>
                  ))}
                </ol>
              ) : null}
            </section>
          ) : null}

          {needsLine && !(questions && questions.length > 0) ? (
            <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
              <h3 className="m-0 text-sub font-semibold text-needs">What is missing</h3>
              <p className="m-0 text-sub text-ink">{needsLine}</p>
              {missingSettings.length > 0 ? (
                <>
                  <p className="m-0 text-meta font-semibold text-muted">
                    {MISSING_ANSWERS_HEADING}
                  </p>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sub">
                    {missingSettings.map((row) => (
                      <li key={row.href}>
                        <Link href={row.href} onClick={close}>
                          {row.question}
                        </Link>
                        {row.why ? <span className="text-muted"> {row.why}</span> : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {blockedFields.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sub text-ink">
                  {blockedFields.map((field) => (
                    <li key={field.fieldName}>
                      <strong>{field.question}</strong> {blockedFieldWords(field.reason)}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {questions && questions.length > 0 ? (
            <section className="needs-box flex flex-col gap-3 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
              <h3 className="m-0 text-sub font-semibold text-needs">Northstar needs your answer</h3>
              {needsLine ? <p className="m-0 text-sub text-ink">{needsLine}</p> : null}
              <p className="m-0 text-sub text-ink">
                Your answer goes to To approve. Nothing is sent until you say yes there.
              </p>
              {questions.map((q, i) => (
                <TypedAnswerForm
                  key={q.fieldName}
                  applicationId={app.applicationId}
                  question={q}
                  place={questionPlace(i, questions.length)}
                />
              ))}
              {missingSettings.length > 0 ? (
                <>
                  <p className="m-0 text-meta font-semibold text-muted">
                    {MISSING_ANSWERS_HEADING}
                  </p>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sub">
                    {missingSettings.map((row) => (
                      <li key={row.href}>
                        <Link href={row.href} onClick={close}>
                          {row.question}
                        </Link>
                        {row.why ? <span className="text-muted"> {row.why}</span> : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {blockedFields.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sub text-ink">
                  {blockedFields.map((field) => (
                    <li key={field.fieldName}>
                      <strong>{field.question}</strong> {blockedFieldWords(field.reason)}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {now !== null && <ApplicationHistory items={items} now={now} />}
        </div>
        <nav aria-label="What you can do" className="peek-actions">
          {actions.map((action) =>
            action.kind === "outside" ? (
              <a
                key={action.href}
                href={action.href}
                target="_blank"
                rel="noopener noreferrer"
                className="peek-action"
                onClick={close}
              >
                {action.label} <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            ) : (
              <Link
                key={action.href}
                href={action.href}
                className="peek-action"
                data-primary={action.href === fullPage}
                onClick={close}
              >
                {action.label}
                {action.href === fullPage ? (
                  <Maximize2 size={15} aria-hidden="true" />
                ) : (
                  <ChevronRight size={17} aria-hidden="true" />
                )}
              </Link>
            ),
          )}
        </nav>
      </div>
    </>
  );
}

// One application's timeline and, when it stopped at questions, its questions. A questions read
// that fails only leaves the questions out (the full page still has them).
async function load(applicationId: string): Promise<Loaded> {
  const id = encodeURIComponent(applicationId);
  try {
    const res = await apiFetch(`/api/applications/timeline?id=${id}`, { cache: "no-store" });
    if (!res.ok) return { kind: "unreadable" };
    const body = TimelineBody.safeParse(await res.json());
    if (!body.success) return { kind: "unreadable" };
    const application = body.data.application;
    let questions: WaitingQuestion[] | null = null;
    let settings: { field: string; reason: string }[] = [];
    let blockedFields: { fieldName: string; question: string; reason: string }[] = [];
    if (asksQuestions(application)) {
      try {
        const q = await apiFetch(`/api/applications/questions?id=${id}`, { cache: "no-store" });
        const parsed = q.ok ? QuestionsBody.safeParse(await q.json()) : null;
        if (parsed?.success) {
          questions = parsed.data.questions;
          settings = parsed.data.settings ?? [];
          blockedFields = parsed.data.blockedFields ?? [];
        }
      } catch {
        questions = null;
      }
    }
    return {
      kind: "ok",
      application,
      items: body.data.items,
      turnedDown: body.data.canPrepareAgain === true,
      postingUrl: body.data.postingUrl ?? null,
      questions,
      settings,
      blockedFields,
      openFailures: body.data.openFailures ?? [],
    };
  } catch {
    return { kind: "unreadable" };
  }
}
