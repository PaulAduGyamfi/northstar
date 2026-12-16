"use client";

import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../../src/client-fetch";
import { COMMON_ERROR, commonResult, saveCommonAnswer } from "../../../../src/common-questions";
import {
  AnswerSaveBody,
  answerLimit,
  answerProblem,
  inlineApprovalWords,
  limitLine,
  QuestionsBody,
  savedWords,
  TYPED_WORDS,
  updateSelection,
  type WaitingQuestion,
} from "../../../../src/typed-answer";
import { UndoCountdown } from "../../../../src/undo-countdown";
import { canUseStory, StoryHelper } from "../../../settings/stories/story-helper";
import { RememberChoice, Remembered } from "../../remember-answer";

// One question's box (NS-341). Saving goes only through the API's session route, which reads the
// question again on the server and files the answer for Paul's OK in Review.
export function TypedAnswerForm({
  applicationId,
  question,
  inline = false,
  onRefresh,
  place = null,
}: {
  applicationId: string;
  question: WaitingQuestion;
  inline?: boolean;
  onRefresh?: (shared?: boolean) => void;
  // "Question 1 of 2" when more than one waits (`questionPlace`).
  place?: string | null;
}) {
  const router = useRouter();
  const refresh = onRefresh ?? (() => router.refresh());
  const onRemembered = useContext(Remembered);
  const [fromStory, setFromStory] = useState(false);
  const [rememberId, setRememberId] = useState<string | null>(null);
  // Opt-in applies to this exact group only, never to a draft, even after an edit.
  const reuse =
    inline && !question.multiple && !question.draft && !question.waiting && !fromStory
      ? question.reuse
      : undefined;
  const remember = Boolean(reuse && rememberId === reuse.id);
  const dirty = useRef(false);
  const [stale, setStale] = useState(false);
  // An unapproved draft may never check a box on someone's behalf.
  const choices = question.multiple ? question.options : undefined;
  const initial = question.savedAnswer?.text ?? (choices ? "" : (question.draft?.text ?? ""));
  const [text, setText] = useState(initial);
  const selected = new Set(choices && text ? text.split("\n") : []);
  const [busy, setBusy] = useState(false);
  const [confirmedSaved, setConfirmedSaved] = useState(question.savedAnswer !== undefined);
  const [saved, setSaved] = useState(!inline && question.waiting);
  const [current, setCurrent] = useState(question);
  const [checkFailed, setCheckFailed] = useState(false);
  useEffect(() => {
    if (dirty.current && !question.savedAnswer) return;
    setCurrent(question);
    setCheckFailed(false);
    setText(initial);
    setConfirmedSaved(question.savedAnswer !== undefined);
    setSaved(!inline && question.waiting);
  }, [question, inline, initial]);

  async function reconcile() {
    const res = await apiFetch(
      `/api/applications/questions?id=${encodeURIComponent(applicationId)}`,
    );
    const parsed = QuestionsBody.safeParse(await res.json());
    if (!res.ok || !parsed.success) return false;
    const stored = parsed.data.saved?.find(
      (a) =>
        a.fieldName === question.fieldName &&
        a.canonicalId === question.confirmationVersion &&
        a.text === text.trim(),
    );
    if (stored) {
      setConfirmedSaved(true);
      dirty.current = false;
      if (inline) refresh();
      return true;
    }
    const fresh = parsed.data.questions.find((q) => q.fieldName === question.fieldName);
    if (!fresh) {
      refresh();
      return false;
    }
    const confirmed = Boolean(
      fresh.approval &&
        fresh.choiceVersion === question.choiceVersion &&
        fresh.draft?.text === text.trim(),
    );
    if (confirmed) {
      setCurrent(fresh);
      dirty.current = false;
      if (inline && !fresh.approval?.effective) refresh();
    }
    return confirmed;
  }
  const [message, setMessage] = useState<string | null>(null);
  // Only the server can say the answer is effective. The drawer owns its question
  // data, so refresh this answer in place without losing edits to other questions.
  async function checkApproval() {
    if (inline) return refresh();
    if (!(await reconcile().catch(() => false))) setCheckFailed(true);
  }
  const approval = confirmedSaved || checkFailed ? undefined : current.approval;
  const boxId = `answer-${question.fieldName}`;

  async function save() {
    if (busy || stale) return;
    const problem = answerProblem(text, question.maxLength);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (reuse && remember) {
        const result = await saveCommonAnswer(reuse.id, text);
        setRememberId(null);
        if (result.kind === "saved") {
          setConfirmedSaved(true);
          dirty.current = false;
          if (onRemembered) onRemembered(result);
          else setMessage(commonResult(result));
          refresh(true);
        } else {
          setMessage(COMMON_ERROR[result.kind]);
          setStale(result.kind === "changed" || result.kind === "unknown");
        }
        return;
      }
      const res = await apiFetch("/api/applications/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          applicationId,
          fieldName: question.fieldName,
          text,
          choiceVersion: question.choiceVersion,
          ...(inline
            ? {
                saveNow: true,
                confirmationVersion: question.confirmationVersion,
                requestId: question.draft?.requestId,
              }
            : {}),
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      const parsed = AnswerSaveBody.safeParse(body);
      const error = body && typeof body === "object" && "error" in body ? body.error : null;
      if (res.status === 409 && (error === "answer_changed" || error === "question_changed")) {
        setMessage(savedWords(res.status, error));
        setStale(true);
        return;
      }
      if (inline) {
        if ([400, 401, 404].includes(res.status)) {
          setMessage(savedWords(res.status, typeof error === "string" ? error : null));
          setStale(
            res.status === 404 ||
              (res.status === 400 &&
                error !== "invalid:too_long" &&
                error !== "invalid:empty" &&
                error !== "invalid:names_company"),
          );
          return;
        }
        if (
          res.ok &&
          parsed.success &&
          parsed.data.status === "saved" &&
          parsed.data.answer.canonicalId === question.confirmationVersion &&
          parsed.data.answer.fieldName === question.fieldName &&
          parsed.data.answer.text === text.trim()
        ) {
          setConfirmedSaved(true);
          dirty.current = false;
          onRemembered?.(null);
          refresh();
          setMessage(
            parsed.data.startedNow
              ? "Saved. Northstar was asked to try this job again now."
              : "Saved. Northstar will check again when it can start.",
          );
          return;
        }
        const confirmed = await reconcile();
        setMessage(
          confirmed
            ? null
            : "We could not confirm this answer was saved. Check for changes before trying again.",
        );
        setStale(!confirmed);
        return;
      }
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
          : inline
            ? "We could not confirm this answer was saved. Check for changes before trying again."
            : "That did not save because Northstar is not answering. Check that it is running, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="application-answer"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {place ? <p className="eyebrow">{place}</p> : null}
      {confirmedSaved || approval || checkFailed || saved ? (
        <>
          {/* No box once saved, so the question isn't a label for one. */}
          <p>{question.question}</p>
          {choices && confirmedSaved ? (
            <details>
              <summary>Show saved choices for this job</summary>
              <ul className="answer-list">
                {[...selected].map((option) => (
                  <li key={option}>{option}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <p>
            {confirmedSaved
              ? "Saved for this job. Northstar can use this answer now."
              : checkFailed
                ? "Open this application again to check the latest answer."
                : (inlineApprovalWords(approval) ?? TYPED_WORDS.waiting)}
            {approval?.effectiveAt && !approval.effective ? (
              <>
                {" "}
                <UndoCountdown until={approval.effectiveAt} onEnd={checkApproval} />
              </>
            ) : null}
          </p>
        </>
      ) : (
        <>
          {choices ? null : <label htmlFor={boxId}>{question.question}</label>}
          {choices ? (
            <fieldset className="choice-line" disabled={busy || stale}>
              <legend className="font-semibold">{question.question}</legend>
              <p className="muted">
                Select all that apply. These choices may be sensitive. Northstar will use them only
                for this job.
              </p>
              {choices.map((option) => (
                <label key={option}>
                  <input
                    type="checkbox"
                    checked={selected.has(option)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      dirty.current = true;
                      setText((value) => updateSelection(choices, value, option, checked));
                    }}
                  />
                  <span className="min-w-0 wrap-anywhere">{option}</span>
                </label>
              ))}
            </fieldset>
          ) : question.options ? (
            <select
              disabled={busy || stale}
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
                disabled={busy || stale}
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
              {canUseStory(question) ? (
                <StoryHelper
                  question={question.question}
                  maxLength={question.maxLength}
                  disabled={busy || stale}
                  onUse={(draft: string) => {
                    dirty.current = true;
                    setFromStory(true);
                    setRememberId(null);
                    setText(draft);
                  }}
                />
              ) : null}
            </>
          )}
          {reuse ? (
            <RememberChoice
              scope={reuse.scope}
              count={reuse.count}
              hint={reuse.hint}
              checked={remember}
              disabled={busy || stale}
              onChange={(checked) => setRememberId(checked ? reuse.id : null)}
            />
          ) : null}
          {remember ? (
            <p className="muted">
              Northstar will try matching jobs again. Your rules for sending still apply.
            </p>
          ) : inline ? (
            <p className="muted">
              Saving confirms this answer for this job. Northstar will try to get it ready now.
              Sending still follows your application approval rules.
            </p>
          ) : null}
          {/* Outlined: one of several saves on the page, so none is the main button (#574). */}
          <button
            type="submit"
            className="secondary"
            disabled={busy || stale || (choices !== undefined && !text)}
          >
            {remember
              ? "Save and remember this answer"
              : inline
                ? "Save and use this answer"
                : TYPED_WORDS.save}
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
            setMessage(null);
            refresh();
          }}
        >
          Load latest answer
        </button>
      ) : null}
    </form>
  );
}
