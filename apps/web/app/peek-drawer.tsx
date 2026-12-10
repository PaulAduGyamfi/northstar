"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { chipOf } from "../src/applications";
import { waitedFor } from "../src/approvals";
import { Unreadable } from "../src/cant-reach";
import { apiFetch } from "../src/client-fetch";
import { asksQuestions, fitWords, nextAfterSent, peekActions } from "../src/peek";
import { type ApplicationView, TimelineBody } from "../src/pipeline";
import { journeySteps } from "../src/progress";
import { QuestionsBody, questionPlace, type WaitingQuestion } from "../src/typed-answer";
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
          <p className="muted m-0" id={titleId}>
            Loading this application…
          </p>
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
  const { application: app, items, postingUrl, questions } = loaded;
  const fit = fitWords(app.fitBand);
  const steps = journeySteps(app.progress);
  const next = nextAfterSent(app);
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

      {questions && questions.length > 0 ? (
        <section className="needs-box flex flex-col gap-3 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
          <h3 className="m-0 text-sub font-semibold text-needs">Northstar needs your answer</h3>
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
    if (asksQuestions(application)) {
      try {
        const q = await apiFetch(`/api/applications/questions?id=${id}`, { cache: "no-store" });
        const parsed = q.ok ? QuestionsBody.safeParse(await q.json()) : null;
        questions = parsed?.success ? parsed.data.questions : null;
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
    };
  } catch {
    return { kind: "unreadable" };
  }
}
