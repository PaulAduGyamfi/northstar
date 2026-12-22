"use client";

import {
  ArrowUpRight,
  BriefcaseBusiness,
  CircleAlert,
  Ellipsis,
  MessageCircleQuestion,
  ScanEye,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useReducer, useRef, useState } from "react";
import { stepLines } from "../src/browser-saw";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import {
  ACCOUNT_WORDS,
  ANSWERS_HREF,
  accountDoneMessage,
  type CardAction,
  cardSteps,
  FORWARD_WORDS,
  type HandoffCard,
  handoffPending,
  handoffPrompt,
  MISSING_WORDS,
  OTHER_OPTIONS,
  type PendingAction,
  retryMessage,
} from "../src/handoffs";
import { JobGrade } from "../src/job-grade";
import { RetryLabel } from "../src/loading-wire";
import { REACH_FAILED } from "../src/plain-words";
import { SITE_ANSWER_HEADING } from "../src/site-answer";
import { Monogram } from "../src/ui";
import styles from "./needs-your-hands.module.css";
import { FillAndOpen, PrefillCode } from "./prefill-code";

// Move keyboard focus to the warning, never straight to the action that retries.
function focusConfirmation(node: HTMLDivElement | null) {
  node?.focus();
}

type Outcome = "submitted" | "gave_up";
const RETRY_PATH = "/api/handoffs/retry";

// "Finish it yourself" (NS-121): each application a challenge stopped, a link to open its page in a
// new tab, and Paul's word on what he did. "I submitted it" moves the application to submitted;
// "I gave up" only closes the handoff. A second click is safe: the API stores the first answer.
// "Pre-fill" (NS-192 slice 4) gives a one-time code for the extension to fill the form with; since
// NS-411 on a job site the general filler opened too, filled by the approved answers' labels.
export function NeedsYourHands({
  cards,
  onApplicationPage = false,
  browserEvidence,
}: {
  cards: HandoffCard[];
  onApplicationPage?: boolean;
  browserEvidence?: ReactNode;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useReducer(handoffPending, new Map<string, PendingAction>());
  // A refusal shows on the card it is about (#794 click-through), never above every card.
  const [error, setErrorFor] = useState<{ handoffId: string; text: string } | null>(null);

  async function resolve(handoffId: string, outcome: Outcome) {
    setBusy({ id: handoffId, action: "other" });
    setErrorFor(null);
    try {
      const res = await apiFetch("/api/handoffs/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoffId, outcome }),
      });
      if (res.status === 401) {
        setErrorFor({ handoffId, text: "You've been signed out. Sign in again." });
        return;
      }
      if (res.status === 409) {
        setErrorFor({
          handoffId,
          text: "That application isn't waiting on you any more, so it wasn't marked submitted. Choose I gave up to clear it.",
        });
        return;
      }
      if (!res.ok) {
        setErrorFor({ handoffId, text: "That didn't save. Try again." });
        return;
      }
      router.refresh();
    } catch (error) {
      setErrorFor({ handoffId, text: isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED });
    } finally {
      setBusy({ id: handoffId, action: null });
    }
  }

  // The card whose "Prepare again" is waiting for a second press (NS-420).
  const [confirming, setConfirming] = useState<string | null>(null);
  const retryButton = useRef<HTMLButtonElement | null>(null);

  // "My account is ready" (NS-322 slice 3d-2d) and "Prepare it again" (NS-420): each a POST whose
  // refusal is a fixed code the card words.
  async function post(
    handoffId: string,
    path: string,
    body: Record<string, unknown>,
    words: (status: number, code: string | null) => string,
  ) {
    setBusy({ id: handoffId, action: path === RETRY_PATH ? "retry" : "other" });
    setErrorFor(null);
    setConfirming(null);
    try {
      const res = await apiFetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoffId, ...body }),
      });
      if (!res.ok) {
        let code: string | null = null;
        try {
          const body: unknown = await res.json();
          if (body && typeof body === "object" && "error" in body) {
            code = typeof body.error === "string" ? body.error : null;
          }
        } catch {
          code = null;
        }
        setErrorFor({ handoffId, text: words(res.status, code) });
        return;
      }
      router.refresh();
    } catch (error) {
      setErrorFor({ handoffId, text: isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED });
    } finally {
      setBusy({ id: handoffId, action: null });
    }
  }

  const accountDone = (handoffId: string) =>
    post(handoffId, "/api/handoffs/account-done", {}, accountDoneMessage);
  const retry = (handoffId: string, notSent: boolean) =>
    post(handoffId, RETRY_PATH, { notSent }, retryMessage);

  function siteLink(card: HandoffCard) {
    if (card.actions.some((a) => a.kind === "link" && a.href === card.href)) return null;
    return card.href ? (
      <a href={card.href} target="_blank" rel="noopener noreferrer">
        Open site <ArrowUpRight size={15} aria-hidden="true" />
      </a>
    ) : (
      <span className="muted">No safe link to open</span>
    );
  }

  function browserLink(card: HandoffCard) {
    return (
      <a href={card.sawHref}>
        <ScanEye size={16} aria-hidden="true" /> See what the browser saw
      </a>
    );
  }

  function actionControl(
    card: HandoffCard,
    action: CardAction,
    primary = false,
    warningId?: string,
  ) {
    const id = card.handoffId;
    const className = primary ? styles.primary : styles.secondary;
    const label = card.jobLabel ? `${action.label}: ${card.jobLabel}` : action.label;
    // NS-602: arms the extension from this press, then opens the job's page.
    if (action.kind === "fill_open") {
      return (
        <FillAndOpen
          key={action.label}
          handoffId={id}
          href={action.href}
          label={action.label}
          ariaLabel={label}
          className={className ?? ""}
        />
      );
    }
    if (action.kind === "link") {
      return action.href.startsWith("/") ? (
        <Link key={action.label} className={className} href={action.href} aria-label={label}>
          {action.label}
        </Link>
      ) : (
        <a
          key={action.label}
          className={className}
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
        >
          {action.label} <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      );
    }
    const retrying = action.kind === "retry" && busy.get(id) === "retry";
    return (
      <button
        type="button"
        key={action.label}
        className={className}
        aria-label={retrying ? `Starting… ${label}` : label}
        aria-describedby={warningId}
        aria-busy={retrying}
        disabled={busy.has(id)}
        onClick={(event) => {
          if (action.kind === "submitted") void resolve(id, "submitted");
          else if (action.kind === "account_done") void accountDone(id);
          // A retry after a press needs a second, explicit decision (NS-420).
          else if (action.notSent) {
            retryButton.current = event.currentTarget;
            setExpanded(null);
            setConfirming(id);
          } else void retry(id, false);
        }}
      >
        <RetryLabel phase={retrying ? "starting" : null}>{action.label}</RetryLabel>
      </button>
    );
  }

  return (
    <ul className={styles.list}>
      {cards.map((card) => {
        const { handoffId: id, job } = card;
        const { main, others, checkFirst } = cardSteps(card);
        const trace =
          card.reason && card.diagnosticSteps ? stepLines(card.reason, card.diagnosticSteps) : [];
        const open = expanded === id;
        const optionsId = `finish-options-${encodeURIComponent(id)}`;
        const needsWarning = main.some((a) => a.kind === "retry" && a.notSent);
        const warningId = needsWarning ? `finish-warning-${encodeURIComponent(id)}` : undefined;
        const prompt = handoffPrompt(card);
        const noReceipt = card.checkSubmission && card.kind === "maybe_sent";
        const showsTitle = !job && !onApplicationPage;
        const questions = card.missing;
        const hasQuestions = questions && (questions.labels.length > 0 || questions.more);
        const toggleLabel = card.jobLabel ? `${OTHER_OPTIONS}: ${card.jobLabel}` : OTHER_OPTIONS;
        // The application page opens its preview in place. Lists link to that same evidence.
        const preview = card === cards[0] ? browserEvidence : null;
        const checks =
          checkFirst || card.account || preview ? (
            <div className={styles.checks}>
              {checkFirst || card.account ? siteLink(card) : null}
              {card.account ? (
                <Link href={ACCOUNT_WORDS.passwordHref}>{ACCOUNT_WORDS.password}</Link>
              ) : null}
              {preview ?? (checkFirst ? browserLink(card) : null)}
            </div>
          ) : null;
        return (
          <li
            key={id}
            className={styles.row}
            data-detail={onApplicationPage}
            data-check={needsWarning}
            aria-label={card.jobLabel}
          >
            {onApplicationPage ? (
              <h2 className={styles.heading}>
                {noReceipt ? (
                  <>
                    <CircleAlert aria-hidden="true" size={18} />
                    {prompt}
                  </>
                ) : (
                  "Finish it yourself"
                )}
              </h2>
            ) : (
              <div className={styles.identity}>
                {job?.company && job.company !== "Unknown company" ? (
                  <Monogram name={job.company} />
                ) : (
                  <span className={styles.placeholder}>
                    <BriefcaseBusiness size={19} aria-hidden="true" />
                  </span>
                )}
                {job ? (
                  <>
                    <Link className={styles.job} href={job.href}>
                      <span>{job.company}</span>
                      <strong>{job.jobTitle}</strong>
                    </Link>
                    {job.fit?.score != null ? (
                      <JobGrade score={job.fit.score} band={job.fit.band} />
                    ) : null}
                  </>
                ) : (
                  <strong>{card.title}</strong>
                )}
              </div>
            )}
            <div className={styles.context}>
              {hasQuestions ? (
                <div className={styles.questions}>
                  <MessageCircleQuestion size={16} aria-hidden="true" />
                  <div>
                    {questions.labels.length === 1 ? (
                      <p>{questions.labels[0]}</p>
                    ) : questions.labels.length > 1 ? (
                      <ul aria-label={MISSING_WORDS.lead}>
                        {questions.labels.map((label) => (
                          <li key={label}>{label}</li>
                        ))}
                      </ul>
                    ) : null}
                    {questions.more ? <p>{questions.more}</p> : null}
                  </div>
                </div>
              ) : !noReceipt && (!showsTitle || prompt !== card.title) ? (
                <p className={styles.reason}>{prompt}</p>
              ) : null}
              {needsWarning ? (
                <p className={styles.warning} id={warningId}>
                  {noReceipt && !onApplicationPage ? (
                    <strong>
                      <CircleAlert aria-hidden="true" size={16} />
                      {prompt}.
                    </strong>
                  ) : null}
                  {!noReceipt ? <CircleAlert aria-hidden="true" size={16} /> : null}
                  <span>{FORWARD_WORDS.notSentWarning}</span>
                </p>
              ) : null}
              {/* NS-602 slice 2: what the job site answered, never proof. The application page shows
                  it in its own section, so only the lists show it here. */}
              {card.siteAnswer && card.siteAnswer.length > 0 && !onApplicationPage ? (
                <div className={styles.reason} role="note" aria-label={SITE_ANSWER_HEADING}>
                  {card.siteAnswer.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              ) : null}
              {needsWarning ? null : checks}
            </div>
            <div className={styles.actions}>
              {needsWarning ? checks : null}
              <div className={styles.choices}>
                {main.map((action, index) =>
                  actionControl(card, action, index === 0 && !needsWarning, warningId),
                )}
              </div>
              <button
                type="button"
                className={styles.toggle}
                aria-label={toggleLabel}
                title={OTHER_OPTIONS}
                aria-expanded={open}
                aria-controls={optionsId}
                onClick={() => {
                  setConfirming(null);
                  setExpanded(open ? null : id);
                }}
              >
                <Ellipsis size={20} aria-hidden="true" />
              </button>
            </div>
            {confirming === id ? (
              <div className={styles.confirm} role="alert" tabIndex={-1} ref={focusConfirmation}>
                <p>
                  Only try again if you know it wasn’t sent. You’ll review it before it goes out.
                </p>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy.has(id)}
                  onClick={() => void retry(id, true)}
                >
                  {FORWARD_WORDS.confirm}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setConfirming(null);
                    retryButton.current?.focus();
                  }}
                >
                  {FORWARD_WORDS.cancel}
                </button>
              </div>
            ) : null}
            <div id={optionsId} className={styles.options} hidden={!open}>
              {!showsTitle && (hasQuestions || prompt !== card.title) ? (
                <p className={styles.reason}>{card.title}</p>
              ) : null}
              {job && !onApplicationPage && job.fit?.score == null ? <p>Fit unavailable</p> : null}
              {trace.length ? <p>How far it got: {trace.at(-1)}</p> : null}
              {card.account ? <p>{ACCOUNT_WORDS.after}</p> : null}
              {card.kind === "page" && card.lead ? <p>{card.lead}</p> : null}
              {card.actions.some((a) => a.kind === "retry") ? (
                <p>{FORWARD_WORDS.retryAfter}</p>
              ) : null}
              <div className={styles.checks}>
                {questions ? <Link href={ANSWERS_HREF}>{MISSING_WORDS.save}</Link> : null}
                {!checkFirst && !card.account ? siteLink(card) : null}
                {!checkFirst && !preview ? browserLink(card) : null}
              </div>
              {card.prefill ? <PrefillCode handoffId={id} /> : null}
              <div className={styles.moreActions}>
                {others.map((action) => actionControl(card, action))}
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy.has(id)}
                  onClick={() => void resolve(id, "gave_up")}
                >
                  I gave up
                </button>
              </div>
            </div>
            {error?.handoffId === id ? (
              <p className="error" role="alert">
                {error.text}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
