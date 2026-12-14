"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../../src/client-fetch";
import {
  AnswerSaveBody,
  answerLimit,
  answerProblem,
  inlineApprovalWords,
  limitLine,
  QuestionsBody,
  savedWords,
  TYPED_WORDS,
  type WaitingQuestion,
} from "../../../../src/typed-answer";

// One question's box (NS-341). Saving goes only through the API's session route, which reads the
// question again on the server and files the answer for Paul's OK in To approve.
export function TypedAnswerForm({
  applicationId,
  question,
  inline = false,
  place = null,
}: {
  applicationId: string;
  question: WaitingQuestion;
  inline?: boolean;
  // "Question 1 of 2" when more than one waits (`questionPlace`).
  place?: string | null;
}) {
  const router = useRouter();
  const dirty = useRef(false);
  const [stale, setStale] = useState(false);
  const [text, setText] = useState(question.draft?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(!inline && question.waiting);
  const [current, setCurrent] = useState(question);
  useEffect(() => {
    if (dirty.current) return;
    setCurrent(question);
    setText(question.draft?.text ?? "");
    setSaved(!inline && question.waiting);
  }, [question, inline]);
  useEffect(() => {
    if (!inline || !current.approval || current.approval.effective) return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [inline, current.approval, router]);

  async function reconcile() {
    const res = await apiFetch(
      `/api/applications/questions?id=${encodeURIComponent(applicationId)}`,
    );
    const parsed = QuestionsBody.safeParse(await res.json());
    if (!res.ok || !parsed.success) return false;
    const fresh = parsed.data.questions.find((q) => q.fieldName === question.fieldName);
    if (!fresh) {
      router.refresh();
      return false;
    }
    const confirmed = Boolean(fresh.approval && fresh.draft?.text === text.trim());
    if (confirmed) {
      setCurrent(fresh);
      dirty.current = false;
    }
    return confirmed;
  }
  const [message, setMessage] = useState<string | null>(null);
  const boxId = `answer-${question.fieldName}`;

  async function save() {
    const problem = answerProblem(text, question.maxLength);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/applications/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          applicationId,
          fieldName: question.fieldName,
          text,
          choiceVersion: question.choiceVersion,
          ...(inline ? { approve: true, requestId: question.draft?.requestId } : {}),
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      const parsed = AnswerSaveBody.safeParse(body);
      if (inline) {
        const confirmed = await reconcile();
        if (res.ok && parsed.success && parsed.data.status === "approved" && confirmed) {
          setMessage(null);
        } else {
          setMessage(
            confirmed
              ? null
              : "We could not confirm this answer was approved. Check for changes before trying again.",
          );
          setStale(!confirmed);
        }
        return;
      }
      const error = body && typeof body === "object" && "error" in body ? body.error : null;
      setMessage(savedWords(res.status, typeof error === "string" ? error : null));
      if ((res.ok && parsed.success && parsed.data.status === "filed") || res.status === 409)
        setSaved(true);
      else if (res.ok) setMessage("We could not confirm this answer was saved. Check for changes.");
    } catch (error) {
      if (inline) {
        const confirmed = await reconcile().catch(() => false);
        if (confirmed) {
          setMessage(null);
          return;
        }
        setStale(true);
      }
      setMessage(
        isTimeout(error)
          ? TIMED_OUT_MESSAGE
          : "That did not save because Northstar is not answering. Check that it is running, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {place ? <p className="eyebrow">{place}</p> : null}
      {(inline ? current.approval !== undefined : saved) ? (
        <>
          {/* No box once saved, so the question isn't a label for one. */}
          <p>{question.question}</p>
          <p>{inline ? inlineApprovalWords(current.approval) : TYPED_WORDS.waiting}</p>
        </>
      ) : (
        <>
          <label htmlFor={boxId}>{question.question}</label>
          {question.options ? (
            <select
              id={boxId}
              value={text}
              onChange={(e) => {
                dirty.current = true;
                setText(e.target.value);
              }}
            >
              <option value="">Choose an answer</option>
              {question.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : (
            <>
              <textarea
                id={boxId}
                value={text}
                maxLength={answerLimit(question.maxLength)}
                rows={5}
                onChange={(e) => {
                  dirty.current = true;
                  setText(e.target.value);
                }}
              />
              <p className="muted">{limitLine(question.maxLength)}</p>
            </>
          )}
          {/* Outlined: one of several saves on the page, so none is the main button (#574). */}
          <button type="submit" className="secondary" disabled={busy || stale}>
            {inline ? "Approve this answer" : TYPED_WORDS.save}
          </button>
        </>
      )}
      {/* One message area that stays mounted, so a save's words stay on screen. */}
      <p role="status">{message}</p>
      {stale ? (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setStale(false);
            dirty.current = false;
            router.refresh();
          }}
        >
          Load latest answer
        </button>
      ) : null}
    </form>
  );
}
