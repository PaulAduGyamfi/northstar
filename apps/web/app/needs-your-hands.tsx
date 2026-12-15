"use client";

import { ArrowUpRight, BriefcaseBusiness, ChevronDown, CircleAlert, ScanEye } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useReducer, useState } from "react";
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
  MISSING_WORDS,
  OTHER_OPTIONS,
  type PendingAction,
  retryMessage,
} from "../src/handoffs";
import { JobGrade } from "../src/job-grade";
import { RetryLabel } from "../src/loading-wire";
import { REACH_FAILED } from "../src/plain-words";
import { Monogram } from "../src/ui";
import styles from "./needs-your-hands.module.css";
import { PrefillCode } from "./prefill-code";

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

  // The card whose "It didn't go through" is waiting for Paul's second press (NS-420).
  const [confirming, setConfirming] = useState<string | null>(null);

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

  // Keep both ways to check a possible submission beside the decision.
  function checkLinks(card: HandoffCard) {
    return (
      <>
        {card.actions.some((a) => a.kind === "link" && a.href === card.href) ? null : card.href ? (
          <a href={card.href} target="_blank" rel="noopener noreferrer">
            Open the page <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        ) : (
          <span className="muted">No safe link to open</span>
        )}
        {browserEvidence ? null : (
          <a href={card.sawHref}>
            <ScanEye size={16} aria-hidden="true" /> See what the browser saw
          </a>
        )}
      </>
    );
  }

  function actionControl(card: HandoffCard, action: CardAction, primary = false) {
    const id = card.handoffId;
    const className = primary ? styles.primary : styles.secondary;
    const label = card.jobLabel ? `${action.label}: ${card.jobLabel}` : action.label;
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
        aria-busy={retrying}
        disabled={busy.has(id)}
        onClick={() => {
          if (action.kind === "submitted") void resolve(id, "submitted");
          else if (action.kind === "account_done") void accountDone(id);
          // A retry after a press needs a second, explicit decision (NS-420).
          else if (action.notSent) setConfirming(id);
          else void retry(id, false);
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
        return (
          <li
            key={id}
            className={styles.row}
            data-detail={onApplicationPage}
            aria-label={card.jobLabel}
          >
            {onApplicationPage ? (
              <h2 className={styles.heading}>Finish it yourself</h2>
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
                    <JobGrade
                      score={job.fit?.score}
                      band={job.fit?.band}
                      words={job.fit ? undefined : "Fit unavailable"}
                    />
                  </>
                ) : (
                  <strong>{card.title}</strong>
                )}
              </div>
            )}
            <div className={styles.context}>
              {job || onApplicationPage ? (
                <strong className={styles.reason}>{card.title}</strong>
              ) : null}
              {card.checkSubmission ? (
                <p>Check the site or your email before you send it again.</p>
              ) : null}
              {card.lead ? <p>{card.lead}</p> : null}
              {card.account ? (
                <p>
                  {ACCOUNT_WORDS.lead} {ACCOUNT_WORDS.after}{" "}
                  <Link href={ACCOUNT_WORDS.passwordHref}>{ACCOUNT_WORDS.password}</Link>
                </p>
              ) : null}
              {card.missing ? (
                <div className={styles.questions}>
                  {card.missing.labels.length > 0 ? (
                    <>
                      <p>{MISSING_WORDS.lead}</p>
                      <ul>
                        {card.missing.labels.map((label) => (
                          <li key={label}>{label}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {card.missing.more ? <p>{card.missing.more}</p> : null}
                  <p>
                    {MISSING_WORDS.none} <Link href={ANSWERS_HREF}>{MISSING_WORDS.save}</Link>
                  </p>
                </div>
              ) : null}
              {checkFirst ? <div className={styles.checks}>{checkLinks(card)}</div> : null}
              {card === cards[0] ? browserEvidence : null}
              {needsWarning ? (
                <p className={styles.warning}>
                  <CircleAlert aria-hidden="true" size={16} /> {FORWARD_WORDS.notSentWarning}
                </p>
              ) : null}
            </div>
            <div className={styles.actions} data-many={main.length > 1}>
              {main.map((action, index) =>
                actionControl(card, action, index === 0 && !needsWarning),
              )}
              <button
                type="button"
                className={styles.toggle}
                aria-expanded={open}
                aria-controls={optionsId}
                onClick={() => setExpanded(open ? null : id)}
              >
                {OTHER_OPTIONS}
                <ChevronDown size={15} aria-hidden="true" />
              </button>
            </div>
            {main.some((a) => a.kind === "retry") ? (
              <p className={styles.note}>{FORWARD_WORDS.retryAfter}</p>
            ) : null}
            {confirming === id ? (
              <div className={styles.confirm} role="alert">
                <p>{FORWARD_WORDS.notSentWarning}</p>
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
                  onClick={() => setConfirming(null)}
                >
                  {FORWARD_WORDS.cancel}
                </button>
              </div>
            ) : null}
            <div id={optionsId} className={styles.options} hidden={!open}>
              {trace.length ? <p>How far it got: {trace.at(-1)}</p> : null}
              {checkFirst ? null : checkLinks(card)}
              {others.map((action) => actionControl(card, action))}
              {card.prefill ? <PrefillCode handoffId={id} /> : null}
              <button
                type="button"
                className={styles.secondary}
                disabled={busy.has(id)}
                onClick={() => void resolve(id, "gave_up")}
              >
                I gave up
              </button>
              {others.some((a) => a.kind === "retry") ? <p>{FORWARD_WORDS.retryAfter}</p> : null}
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
