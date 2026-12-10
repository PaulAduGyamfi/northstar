"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import {
  ACCOUNT_WORDS,
  ANSWERS_HREF,
  accountDoneMessage,
  type HandoffCard,
  MISSING_WORDS,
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

  // "My account is ready" (NS-322 slice 3d-2d): only on an account step's card.
  async function accountDone(handoffId: string) {
    setBusy(handoffId);
    setErrorFor(null);
    try {
      const res = await apiFetch("/api/handoffs/account-done", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoffId }),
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
        setErrorFor({ handoffId, text: accountDoneMessage(res.status, code) });
        return;
      }
      router.refresh();
    } catch (error) {
      setErrorFor({ handoffId, text: isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <ul className="switch-list">
        {cards.map((card) => (
          <li key={card.handoffId}>
            <span>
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
            <span>
              {card.href ? (
                <a href={card.href} target="_blank" rel="noopener noreferrer">
                  Open the page
                </a>
              ) : (
                <span className="muted">No safe link to open</span>
              )}{" "}
              <a className="link-arrow" href={card.sawHref}>
                See what the browser saw
              </a>{" "}
              {card.prefill ? (
                <>
                  <PrefillCode handoffId={card.handoffId} />{" "}
                </>
              ) : null}
              {card.account ? (
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === card.handoffId}
                    onClick={() => void accountDone(card.handoffId)}
                  >
                    {ACCOUNT_WORDS.button}
                  </button>{" "}
                </>
              ) : null}
              {/* An account step's stop sent nothing, so "I submitted it" would record a wrong
                  status: that card offers "My account is ready" in its place. */}
              {card.account ? null : (
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === card.handoffId}
                    onClick={() => void resolve(card.handoffId, "submitted")}
                  >
                    I submitted it
                  </button>{" "}
                </>
              )}
              <button
                type="button"
                className="secondary"
                disabled={busy === card.handoffId}
                onClick={() => void resolve(card.handoffId, "gave_up")}
              >
                I gave up
              </button>
            </span>
            {error?.handoffId === card.handoffId ? (
              <p className="error" role="alert">
                {error.text}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
