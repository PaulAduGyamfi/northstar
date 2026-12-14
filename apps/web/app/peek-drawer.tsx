"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MISSING_ANSWERS_HEADING, missingAnswerRows } from "../src/answers";
import { chipOf } from "../src/applications";
import { waitedFor } from "../src/approvals";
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
import { LoadingWire } from "../src/loading-wire";
import { asksQuestions, fitWords, nextAfterSent, peekActions } from "../src/peek";
import { type ApplicationView, type OpenFailureView, TimelineBody } from "../src/pipeline";
import { journeySteps, progressLine } from "../src/progress";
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
      items: { occurredAt: string; line: string }[];
      postingUrl: string | null;
      questions: WaitingQuestion[] | null;
      settings: { field: string; reason: string }[];
      blockedFields: { fieldName: string; question: string; reason: string }[];
      openFailures: OpenFailureView[];
    };

// How many of the newest things that happened the drawer lists; the full page has them all.
const LAST_EVENTS = 4;

export function PeekDrawer({
  applicationId,
  onClose,
}: {
  applicationId: string | null;
  onClose: () => void;
}) {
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
    void load(applicationId).then((result) => {
      if (current) setLoaded(result);
    });
    return () => {
      current = false;
    };
  }, [applicationId]);

  const titleId = "peek-title";
  return (
    <dialog
      ref={dialog}
      className="peek"
      aria-labelledby={titleId}
      // Escape and the Close button close it (UX-043: every gesture has a button and a key).
      onClose={onClose}
    >
      <div className="peek-sheet flex flex-col gap-5 p-5">
        {/* Close at the top too (#574's walkthrough: the only one sat below the fold on a phone). */}
        <div className="relative flex items-center justify-center">
          <span className="peek-handle h-1.5 w-10 rounded-full bg-raised" aria-hidden="true" />
          <button
            type="button"
            className="peek-close absolute right-0 rounded-full border border-hairline bg-track px-4 text-sub font-medium text-ink hover:bg-hover"
            onClick={() => dialog.current?.close()}
          >
            Close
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
        <button
          type="button"
          className="w-full rounded-full border border-hairline bg-track text-sub font-medium text-ink hover:bg-hover"
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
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
  const fit = fitWords(app.fitBand);
  const steps = journeySteps(app.progress);
  const next = nextAfterSent(app);
  const needsLine = app.progress?.step === "needs_you" ? progressLine(app.progress) : null;
  const prepBlocker =
    app.progress?.step === "not_started" || app.progress?.step === "not_running"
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
      <header className="flex items-start gap-4">
        <Monogram name={app.company ?? app.jobTitle ?? ""} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="m-0 text-head font-semibold text-ink">
            {app.jobTitle ?? "Untitled job"}
          </h2>
          <p className="m-0 text-sub text-muted">{app.company ?? "Unknown company"}</p>
        </div>
        {fit ? (
          // Green only for a strong match: "Weak match" in green said two things at once.
          <span
            className={`fit-pill shrink-0 rounded-full border px-3 py-1 text-meta font-semibold ${
              app.fitBand === "queue" ? "border-sent text-sent" : "border-hairline text-muted"
            }`}
          >
            {fit}
          </span>
        ) : null}
      </header>

      {steps ? (
        <section aria-label="Steps">
          <ol
            className="peek-steps m-0 flex list-none flex-col gap-2 p-0"
            // The step it is at is amber when it waits for Paul, cyan while Northstar works.
            data-needs={chipOf(app) === "needs" ? "true" : "false"}
          >
            {steps.map((step) => (
              <li
                key={step.label}
                className="flex items-center gap-3 text-sub"
                data-state={step.state}
              >
                <span className="peek-step-dot size-2.5 shrink-0 rounded-full" aria-hidden="true" />
                <span className={step.state === "next" ? "text-muted" : "text-ink"}>
                  {step.label}
                  <span className="visually-hidden">{STATE_WORDS[step.state]}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {next ? <p className="m-0 text-sub text-muted">{next}</p> : null}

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

      {blocker ? (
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
              <p className="m-0 text-meta font-semibold text-muted">{MISSING_ANSWERS_HEADING}</p>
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
              <p className="m-0 text-meta font-semibold text-muted">{MISSING_ANSWERS_HEADING}</p>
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

      {items.length > 0 ? (
        <section aria-labelledby="peek-happened">
          <h3 id="peek-happened" className="m-0 mb-2 text-sub font-semibold text-muted">
            What happened
          </h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {items.map((item) => (
              <li key={`${item.occurredAt}-${item.line}`} className="text-sub text-ink">
                {item.line}
                {now === null ? null : (
                  <span className="text-meta text-muted"> · {agoWords(item.occurredAt, now)}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <nav aria-label="What you can do" className="flex flex-col gap-2">
        {peekActions(app, postingUrl).map((action) =>
          action.kind === "outside" ? (
            <a
              key={action.href}
              href={action.href}
              target="_blank"
              rel="noopener noreferrer"
              className="peek-action"
              onClick={close}
            >
              {action.label}
            </a>
          ) : (
            <Link key={action.href} href={action.href} className="peek-action" onClick={close}>
              {action.label}
            </Link>
          ),
        )}
      </nav>
    </>
  );
}

// Each step's state in words, for screen readers (the dot says it in color).
const STATE_WORDS = { done: ", done", now: ", now", next: ", still to come" } as const;

// "2 hours ago", or "Just now".
function agoWords(at: string, now: number): string {
  const waited = waitedFor(at, now);
  return waited === "just now" ? "Just now" : `${waited} ago`;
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
      items: body.data.items.slice(-LAST_EVENTS).reverse(),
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
