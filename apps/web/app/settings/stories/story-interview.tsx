"use client";

import { useState } from "react";
import { isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  answeredFollowUps,
  type FollowUpView,
  type InterviewView,
  keepStory,
  MAX_ANSWER,
  PART_HEADINGS,
  type Post,
  requestDraft,
  type StoryDraftView,
  saveAnswers,
  scriptDone,
  scriptRows,
  sendFollowUps,
  skipLine,
  tagWords,
} from "../../../src/stories";

// One resume line's story interview (NS-324 slice 4b): answer the questions (each saved as it is
// sent, so leaving loses nothing), draft, answer any follow-ups, then keep the story, draft again or
// skip the line. Every step goes through `post` (the API's session endpoints); the page sends only
// Paul's answers and ids, never story text: the API saves only the draft it checked. When the line
// is finished, `onDone` hands its words to the area around it, which outlives this component.
export function StoryInterview({
  view,
  post,
  onDone,
}: {
  view: InterviewView;
  post: Post;
  onDone: (lines: string[]) => void;
}) {
  const atom = view.atom;
  const [interviewId, setInterviewId] = useState(view.interviewId);
  const [typed, setTyped] = useState<Record<number, string>>({});
  // Answers saved from this page since it loaded: shown as text, never sent again.
  const [saved, setSaved] = useState<Record<number, string>>({});
  const [followUps, setFollowUps] = useState<FollowUpView[] | null>(view.followUps);
  const [draft, setDraft] = useState<StoryDraftView | null>(view.draft);
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  if (atom === null) return null;

  // Runs one step, saying in the live region what is happening and what went wrong.
  async function step(working: string, run: () => Promise<void>) {
    setBusy(working);
    setMessages([working]);
    try {
      await run();
    } catch (error) {
      setMessages([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(null);
    }
  }

  async function draftNow(id: string) {
    const result = await requestDraft(post, id);
    if (result.kind === "draft") {
      setFollowUps(null);
      setDraft(result.draft);
      setMessages([]);
    } else if (result.kind === "follow_ups") {
      setDraft(null);
      setFollowUps(result.followUps);
      setMessages([]);
    } else if (result.kind === "closed") {
      onDone(result.lines);
    } else {
      setDraft(null);
      setFollowUps(null);
      setMessages(result.lines);
    }
  }

  const answerAndDraft = () =>
    step("Writing your story…", async () => {
      const result = await saveAnswers(post, view, typed, saved, interviewId);
      if (result.interviewId !== null) setInterviewId(result.interviewId);
      setSaved((s) => ({ ...s, ...result.saved }));
      if (result.closed === true) {
        onDone(result.problem === null ? [] : [result.problem]);
        return;
      }
      if (result.problem !== null || result.interviewId === null) {
        setMessages([result.problem ?? ""]);
        return;
      }
      await draftNow(result.interviewId);
    });

  const answerFollowUpsAndDraft = () =>
    step("Writing your story…", async () => {
      if (interviewId === null || followUps === null) return;
      const sent = await sendFollowUps(post, interviewId, followUps, typed);
      if (sent.problem !== null) {
        // Questions the server forgot can't be answered: go back to drafting.
        if (sent.expired) setFollowUps(null);
        setMessages([sent.problem]);
        return;
      }
      await draftNow(interviewId);
    });

  const finish = (result: { done: boolean; lines: string[] }) => {
    if (result.done) onDone(result.lines);
    else setMessages(result.lines);
  };

  const keep = () =>
    step("Saving your story…", async () => {
      if (interviewId === null || draft === null) return;
      finish(await keepStory(post, interviewId, draft.draftId));
    });

  const skip = () =>
    step("Skipping this line…", async () => {
      if (interviewId === null) return;
      finish(await skipLine(post, interviewId));
    });

  const rows = scriptRows(view);
  const done = scriptDone(view, saved);
  const skipButton =
    interviewId !== null ? (
      <button type="button" disabled={busy !== null} onClick={() => void skip()}>
        Skip this line
      </button>
    ) : null;
  return (
    <div>
      <h2>
        {atom.title !== null && atom.employer !== null
          ? `${atom.title} at ${atom.employer}`
          : "From your resume"}
      </h2>
      <blockquote>{atom.line}</blockquote>

      {draft !== null ? (
        <section aria-label="Your draft story">
          <h3>{draft.title}</h3>
          {PART_HEADINGS.map(([part, heading]) => (
            <div key={part}>
              <h4>{heading}</h4>
              <p>{draft[part].text}</p>
              {draft[part].quotes.map((quote, i) => (
                // A part may quote the same words twice.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                <p key={i} className="muted">
                  From your answer: "{quote}"
                </p>
              ))}
            </div>
          ))}
          {tagWords(draft.competencies).length > 0 ? (
            <p className="muted">It shows: {tagWords(draft.competencies).join(", ")}</p>
          ) : null}
          <div className="form-actions">
            <button
              type="button"
              className="primary"
              disabled={busy !== null}
              onClick={() => void keep()}
            >
              Keep this story
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void step("Writing your story…", async () => {
                  if (interviewId !== null) await draftNow(interviewId);
                })
              }
            >
              Draft again
            </button>
            {skipButton}
          </div>
        </section>
      ) : followUps !== null ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void answerFollowUpsAndDraft();
          }}
        >
          <p>A couple more questions to fill the story in. You can leave one empty.</p>
          {followUps.map((f) => (
            <div key={f.position}>
              <label htmlFor={`follow-${f.position}`}>{f.question}</label>
              <textarea
                id={`follow-${f.position}`}
                className="field"
                rows={3}
                maxLength={MAX_ANSWER}
                value={typed[f.position] ?? ""}
                onChange={(e) => setTyped({ ...typed, [f.position]: e.target.value })}
              />
            </div>
          ))}
          <div className="form-actions">
            <button type="submit" className="primary" disabled={busy !== null}>
              {busy ?? "Save and draft my story"}
            </button>
            {skipButton}
          </div>
        </form>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void answerAndDraft();
          }}
        >
          {rows.map((row) => {
            const stored = row.answer ?? saved[row.position];
            return stored !== undefined ? (
              // Saved answers stay as they are: the first answer counts.
              <div key={row.position}>
                <p className="muted">{row.label}</p>
                <p>{stored === "" ? "(left empty)" : stored}</p>
              </div>
            ) : (
              <div key={row.position}>
                <label htmlFor={`answer-${row.position}`}>{row.label}</label>
                <textarea
                  id={`answer-${row.position}`}
                  className="field"
                  rows={4}
                  maxLength={MAX_ANSWER}
                  value={typed[row.position] ?? ""}
                  onChange={(e) => setTyped({ ...typed, [row.position]: e.target.value })}
                />
              </div>
            );
          })}
          {answeredFollowUps(view).map((q) => (
            <div key={q.position}>
              <p className="muted">{q.question}</p>
              <p>{q.answer === "" ? "(left empty)" : q.answer}</p>
            </div>
          ))}
          <div className="form-actions">
            <button type="submit" className="primary" disabled={busy !== null}>
              {busy ?? (done ? "Draft my story" : "Save and draft my story")}
            </button>
            {skipButton}
          </div>
        </form>
      )}
      <div role="status" aria-live="polite">
        {messages.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
    </div>
  );
}
