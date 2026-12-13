"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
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
  MISSING_WORDS,
  OTHER_OPTIONS,
  retryMessage,
} from "../src/handoffs";
import { REACH_FAILED } from "../src/plain-words";
import { PrefillCode } from "./prefill-code";

type Outcome = "submitted" | "gave_up";

// "Finish it yourself" (NS-121): each application a challenge stopped, a link to open its page in a
// new tab, and Paul's word on what he did. "I submitted it" moves the application to submitted;
// "I gave up" only closes the handoff. A second click is safe: the API stores the first answer.
// "Pre-fill" (NS-192 slice 4) gives a one-time code for the extension to fill the form with; since
// NS-411 on a job site the general filler opened too, filled by the approved answers' labels.
export function NeedsYourHands({ cards }: { cards: HandoffCard[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  // A refusal shows on the card it is about (#794 click-through), never above every card.
  const [error, setErrorFor] = useState<{ handoffId: string; text: string } | null>(null);

  async function resolve(handoffId: string, outcome: Outcome) {
    setBusy(handoffId);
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
      setBusy(null);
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
    setBusy(handoffId);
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
      setBusy(null);
    }
  }

  const accountDone = (handoffId: string) =>
    post(handoffId, "/api/handoffs/account-done", {}, accountDoneMessage);
  const retry = (handoffId: string, notSent: boolean) =>
    post(handoffId, "/api/handoffs/retry", { notSent }, retryMessage);

  // The pages Paul checks before choosing: the job site's own page, where no step already opens
  // it, and what the browser saw.
  function checkLinks(card: HandoffCard) {
    return (
      <>
        {card.actions.some((a) => a.kind === "link" && a.href === card.href) ? null : card.href ? (
          <>
            <a href={card.href} target="_blank" rel="noopener noreferrer">
              Open the page
            </a>{" "}
          </>
        ) : (
          <>
            <span className="muted">No safe link to open</span>{" "}
          </>
        )}
        <a className="link-arrow" href={card.sawHref}>
          See what the browser saw
        </a>{" "}
      </>
    );
  }

  // One step forward, as its kind says.
  function actionControl(card: HandoffCard, action: CardAction) {
    const id = card.handoffId;
    switch (action.kind) {
      case "link":
        // The job site opens in a new tab; the answers page is Northstar's own.
        return action.href.startsWith("/") ? (
          <a className="link-arrow" href={action.href}>
            {action.label}
          </a>
        ) : (
          <a href={action.href} target="_blank" rel="noopener noreferrer">
            {action.label}
          </a>
        );
      case "submitted":
        return (
          <button
            type="button"
            className="secondary"
            disabled={busy === id}
            onClick={() => void resolve(id, "submitted")}
          >
            {action.label}
          </button>
        );
      case "account_done":
        return (
          <button
            type="button"
            className="secondary"
            disabled={busy === id}
            onClick={() => void accountDone(id)}
          >
            {action.label}
          </button>
        );
      case "retry":
        // "It didn't go through" asks once more first: if Paul is wrong, it applies twice.
        return (
          <button
            type="button"
            className="secondary"
            disabled={busy === id}
            onClick={() => (action.notSent ? setConfirming(id) : void retry(id, false))}
          >
            {action.label}
          </button>
        );
    }
  }

  return (
    <>
      <ul className="switch-list">
        {cards.map((card) => {
          const trace =
            card.reason && card.diagnosticSteps ? stepLines(card.reason, card.diagnosticSteps) : [];
          return (
            <li key={card.handoffId}>
              <span>
                {card.jobLabel ? <span className="muted">{card.jobLabel} · </span> : null}
                <strong>{card.title}</strong>{" "}
                {card.checkSubmission ? (
                  <span className="muted">
                    Check the site or your email before you send it again.{" "}
                  </span>
                ) : null}
                <span className="status-label" data-on={false}>
                  Finish it yourself
                </span>
                {/* What kind of stop it is, and what to do next (NS-411). */}
                {card.lead ? <span className="muted"> {card.lead}</span> : null}
                {trace.length > 0 ? (
                  <span className="muted"> How far it got: {trace.at(-1)}</span>
                ) : null}
                {card.account ? (
                  <span className="muted">
                    {ACCOUNT_WORDS.lead} {ACCOUNT_WORDS.after}{" "}
                    <a className="link-arrow" href={ACCOUNT_WORDS.passwordHref}>
                      {ACCOUNT_WORDS.password}
                    </a>
                  </span>
                ) : null}
                {card.missing ? (
                  <span className="handoff-missing">
                    {card.missing.labels.length > 0 ? (
                      <>
                        <span>{MISSING_WORDS.lead}</span>
                        <ul>
                          {card.missing.labels.map((label) => (
                            <li key={label}>{label}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    {card.missing.more ? <span>{card.missing.more}</span> : null}
                    <span className="muted">{MISSING_WORDS.none}</span>
                    <a className="link-arrow" href={ANSWERS_HREF}>
                      {MISSING_WORDS.save}
                    </a>
                  </span>
                ) : null}
              </span>
              {/* One main step (NS-432): the first that moves the card forward; the rest are folded.
                A card that may have gone out keeps every step and the pages to check in view. */}
              {cardSteps(card).main.length > 0 ? (
                <span>
                  {cardSteps(card).main.map((action) => (
                    <span key={`${action.kind}:${action.label}`}>
                      {actionControl(card, action)}{" "}
                    </span>
                  ))}
                  {cardSteps(card).checkFirst ? checkLinks(card) : null}
                </span>
              ) : null}
              <details className="fold">
                <summary>{OTHER_OPTIONS}</summary>
                <span>
                  {cardSteps(card).others.map((action) => (
                    <span key={`${action.kind}:${action.label}`}>
                      {actionControl(card, action)}{" "}
                    </span>
                  ))}
                  {cardSteps(card).checkFirst ? null : checkLinks(card)}
                  {card.prefill ? (
                    <>
                      <PrefillCode handoffId={card.handoffId} />{" "}
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === card.handoffId}
                    onClick={() => void resolve(card.handoffId, "gave_up")}
                  >
                    I gave up
                  </button>
                </span>
              </details>
              {/* After "Prepare it again" the next round always waits for Paul's OK (NS-420). */}
              {card.actions.some((a) => a.kind === "retry") ? (
                <p className="muted">{FORWARD_WORDS.retryAfter}</p>
              ) : null}
              {card.actions.some((a) => a.kind === "retry" && a.notSent) ? (
                <p className="muted">{FORWARD_WORDS.notSentWarning}</p>
              ) : null}
              {confirming === card.handoffId ? (
                <p role="alert">
                  {FORWARD_WORDS.notSentWarning}{" "}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === card.handoffId}
                    onClick={() => void retry(card.handoffId, true)}
                  >
                    {FORWARD_WORDS.confirm}
                  </button>{" "}
                  <button type="button" className="secondary" onClick={() => setConfirming(null)}>
                    {FORWARD_WORDS.cancel}
                  </button>
                </p>
              ) : null}
              {error?.handoffId === card.handoffId ? (
                <p className="error" role="alert">
                  {error.text}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
