"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../../src/client-fetch";
import {
  answerLimit,
  answerProblem,
  limitLine,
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
  const [stale, setStale] = useState(false);
  const [text, setText] = useState(question.draft?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(question.waiting);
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
      const error = res.ok
        ? null
        : (((await res.json().catch(() => ({}))) as { error?: unknown }).error ?? null);
      setMessage(
        inline && res.status === 409
          ? "This answer changed. Check the latest draft."
          : inline && res.ok
            ? null
            : savedWords(res.status, typeof error === "string" ? error : null),
      );
      if (inline && res.status === 409) setStale(true);
      if (res.ok || (!inline && res.status === 409)) setSaved(true);
    } catch (error) {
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
      {saved ? (
        <>
          {/* No box once saved, so the question isn't a label for one. */}
          <p>{question.question}</p>
          <p>
            {inline ? "Approved. Northstar will use it on its next check." : TYPED_WORDS.waiting}
          </p>
        </>
      ) : (
        <>
          <label htmlFor={boxId}>{question.question}</label>
          {question.options ? (
            <select id={boxId} value={text} onChange={(e) => setText(e.target.value)}>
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
                onChange={(e) => setText(e.target.value)}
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
        <button type="button" className="secondary" onClick={() => router.refresh()}>
          Check for changes
        </button>
      ) : null}
    </form>
  );
}
