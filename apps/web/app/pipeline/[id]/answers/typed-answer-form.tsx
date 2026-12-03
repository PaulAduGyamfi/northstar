"use client";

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
}: {
  applicationId: string;
  question: WaitingQuestion;
}) {
  const [text, setText] = useState("");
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
        body: JSON.stringify({ applicationId, fieldName: question.fieldName, text }),
      });
      const error = res.ok
        ? null
        : (((await res.json().catch(() => ({}))) as { error?: unknown }).error ?? null);
      setMessage(savedWords(res.status, typeof error === "string" ? error : null));
      if (res.ok || res.status === 409) setSaved(true);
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
      {saved ? (
        <>
          {/* No box once saved, so the question isn't a label for one. */}
          <p>{question.question}</p>
          <p>{TYPED_WORDS.waiting}</p>
        </>
      ) : (
        <>
          <label htmlFor={boxId}>{question.question}</label>
          <textarea
            id={boxId}
            value={text}
            maxLength={answerLimit(question.maxLength)}
            rows={5}
            onChange={(e) => setText(e.target.value)}
          />
          <p className="muted">{limitLine(question.maxLength)}</p>
          {/* Outlined: one of several saves on the page, so none is the main button (#574). */}
          <button type="submit" className="secondary" disabled={busy}>
            {TYPED_WORDS.save}
          </button>
        </>
      )}
      {/* One message area that stays mounted, so a save's words stay on screen. */}
      <p role="status">{message}</p>
    </form>
  );
}
