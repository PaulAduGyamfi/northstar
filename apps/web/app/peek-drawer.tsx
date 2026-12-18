"use client";

import { ArrowUpRight, ChevronRight, Maximize2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MISSING_ANSWERS_HEADING, missingAnswerRows } from "../src/answers";
import { ApplicationHistory, RelatedEmail } from "../src/application-history";
import { ApplicationProgress } from "../src/application-progress";
import {
  blockerHeading,
  blockerLines,
  isTemporaryHold,
  remainingBlocker,
  retryInWords,
  undoDeadline,
} from "../src/auto-submit-blockers";
import { leadLine, stepLines } from "../src/browser-saw";
import { Unreadable, unreadableLine } from "../src/cant-reach";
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
  watchPickup,
} from "../src/pipeline";
import { isWorking, progressLine } from "../src/progress";
import {
  blockedFieldWords,
  QuestionsBody,
  questionPlace,
  type WaitingQuestion,
} from "../src/typed-answer";
import { Monogram } from "../src/ui";
import { nextVisibleRefresh, REFRESH_MS } from "../src/visible-refresh";
import { TypedAnswerForm } from "./pipeline/[id]/answers/typed-answer-form";
import { AnswerUpdates } from "./pipeline/remember-answer";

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
      waitingForAnswers: boolean;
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
  const reloadAnswers = useRef<((shared?: boolean) => void) | null>(null);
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
    let cancel: (() => void) | undefined;
    const id = applicationId;
    let revision = 0;
    let sharedSaved = false;
    // Chain reads so a slow response can't overwrite a newer one. Keep the last
    // snapshot on a transient error, and stop before touching an answer form.
    const refresh = async (initial = false) => {
      if (!current) return;
      const read = ++revision;
      if (document.hidden) {
        cancel = nextVisibleRefresh(() => void refresh(initial));
        return;
      }
      const result = await load(id, sharedSaved);
      if (!current || read !== revision) return;
      if (result.kind === "unavailable") {
        setLoaded({ kind: "unreadable" });
        return;
      }
      // A temporary read failure after saving must not discard the other edits.
      if (
        !initial &&
        result.kind === "ok" &&
        asksQuestions(result.application) &&
        result.questions === null
      ) {
        cancel = nextVisibleRefresh(refresh);
        return;
      }
      if (initial || result.kind === "ok") {
        setLoaded(result);
        setNow(Date.now());
      }
      let delay = REFRESH_MS;
      if (result.kind === "ok") {
        const app = result.application;
        if (
          result.questions?.length ||
          app.openFailure ||
          result.openFailures.length ||
          result.turnedDown
        )
          return;
        const until = undoDeadline(app.blocker);
        if (
          !until &&
          !result.waitingForAnswers &&
          !watchPickup(app) &&
          !isWorking(app.progress) &&
          app.status !== "submitting"
        )
          return;
        if (until) delay = Math.max(1000, Date.parse(until) - Date.now() + 250);
      }
      cancel = nextVisibleRefresh(refresh, delay);
    };
    reloadAnswers.current = (shared) => {
      if (shared) sharedSaved = true;
      cancel?.();
      void refresh();
    };
    void refresh(true);
    return () => {
      cancel?.();
      reloadAnswers.current = null;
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
            reloadAnswers={(shared) => reloadAnswers.current?.(shared)}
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
  reloadAnswers,
  titleId,
  now,
  close,
}: {
  reloadAnswers: (shared?: boolean) => void;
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
  const unreadableQuestions = asksQuestions(app) && questions === null;
  const noQuestions = questions?.length === 0 && !blockedFields.length && !settings.length;
  const needsLine = loaded.waitingForAnswers
    ? "Your answers are saved. Checking for an update from Northstar."
    : unreadableQuestions
      ? unreadableLine("The questions for this job")
      : noQuestions
        ? "No more questions to show right now."
        : app.progress?.step === "needs_you"
          ? progressLine(app.progress)
          : null;
  const prepBlocker =
    !app.pickup && (app.progress?.step === "not_started" || app.progress?.step === "not_running")
      ? progressLine(app.progress)
      : null;
  const blocker = app.status === "awaiting_approval" ? remainingBlocker(app.blocker) : undefined;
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
            <section className="needs-box">
              <h3 className="m-0 text-sub font-semibold">Why this stopped</h3>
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
                  : "needs-box"
              }
            >
              <h3 className="m-0 text-sub font-semibold">{blockerHeading(blocker)}</h3>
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
            <section className="needs-box">
              <h3 className="m-0 text-sub font-semibold">Why this hasn't started</h3>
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
            <section className="needs-box">
              <h3 className="m-0 text-sub font-semibold">
                {stopReasonSummary(app.stop.reason, app.stop.steps)}
              </h3>
              <p className="m-0 text-sub text-ink">{leadLine(app.stop.reason, app.stop.pressed)}</p>
              <RelatedEmail app={app} />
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
            <section className="needs-box">
              <h3 className="m-0 text-sub font-semibold">
                {noQuestions || unreadableQuestions ? "Answers for this job" : "What is missing"}
              </h3>
              <p className="m-0 text-sub text-ink">{needsLine}</p>
              {unreadableQuestions ? (
                <button className="secondary" type="button" onClick={() => reloadAnswers()}>
                  Try again
                </button>
              ) : null}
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

          <AnswerUpdates key={app.applicationId}>
            {questions && questions.length > 0 ? (
              <section className="needs-box gap-3">
                <h3 className="m-0 text-sub font-semibold">Northstar needs your answer</h3>
                <DrawerAnswers
                  applicationId={app.applicationId}
                  questions={questions}
                  reloadAnswers={reloadAnswers}
                />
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
          </AnswerUpdates>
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

// The drawer owns its data, so refreshing the Next route alone cannot update it.
export function DrawerAnswers({
  applicationId,
  questions,
  reloadAnswers,
}: {
  applicationId: string;
  questions: WaitingQuestion[];
  reloadAnswers: (shared?: boolean) => void;
}) {
  return (
    <>
      {questions.map((q, i) => (
        <TypedAnswerForm
          key={JSON.stringify([
            applicationId,
            q.fieldName,
            q.confirmationVersion,
            q.draft?.requestId,
          ])}
          applicationId={applicationId}
          question={q}
          inline
          onRefresh={reloadAnswers}
          place={questionPlace(i, questions.length)}
        />
      ))}
    </>
  );
}

// One application's timeline and, when it stopped at questions, its questions. A questions read
// that fails only leaves the questions out (the full page still has them).
async function load(
  applicationId: string,
  sharedSaved: boolean,
): Promise<Loaded | { kind: "unavailable" }> {
  const id = encodeURIComponent(applicationId);
  try {
    const res = await apiFetch(`/api/applications/timeline?id=${id}`, { cache: "no-store" });
    if ([401, 403, 404, 410].includes(res.status)) return { kind: "unavailable" };
    if (!res.ok) return { kind: "unreadable" };
    const body = TimelineBody.safeParse(await res.json());
    if (!body.success) return { kind: "unreadable" };
    const application = body.data.application;
    let questions: WaitingQuestion[] | null = null;
    let waitingForAnswers = false;
    let settings: { field: string; reason: string }[] = [];
    let blockedFields: { fieldName: string; question: string; reason: string }[] = [];
    if (asksQuestions(application)) {
      try {
        const q = await apiFetch(`/api/applications/questions?id=${id}`, { cache: "no-store" });
        if (q.status === 401 || q.status === 403) return { kind: "unavailable" };
        const parsed = q.ok ? QuestionsBody.safeParse(await q.json()) : null;
        if (parsed?.success) {
          questions = parsed.data.questions;
          settings = parsed.data.settings ?? [];
          blockedFields = parsed.data.blockedFields ?? [];
          waitingForAnswers =
            questions.length === 0 &&
            !settings.length &&
            !blockedFields.length &&
            Boolean(parsed.data.saved?.length || sharedSaved);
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
      waitingForAnswers,
      settings,
      blockedFields,
      openFailures: body.data.openFailures ?? [],
    };
  } catch {
    return { kind: "unreadable" };
  }
}
