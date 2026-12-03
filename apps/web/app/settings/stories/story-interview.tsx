"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  answeredFollowUps,
  DraftResult,
  type FollowUpView,
  type InterviewView,
  MAX_ANSWER,
  PART_HEADINGS,
  rejectedLines,
  STORY_TIMEOUT_MS,
  type StoryDraftView,
  savedLines,
  scriptDone,
  scriptRows,
  stepProblem,
  tagWords,
  unsaved,
} from "../../../src/stories";

// One resume line's story interview (NS-324 slice 4b): answer the questions (each saved as it is
// sent, so leaving loses nothing), draft, answer any follow-ups, then keep the story, draft again or
// skip the line. Every step goes through the API's session endpoints; the page sends only Paul's
// answers and ids, never story text: the API saves only the draft it checked.
export function StoryInterview({ view }: { view: InterviewView }) {
  const router = useRouter();
  const atom = view.atom;
  const [interviewId, setInterviewId] = useState(view.interviewId);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [followUps, setFollowUps] = useState<FollowUpView[] | null>(view.followUps);
  const [draft, setDraft] = useState<StoryDraftView | null>(view.draft);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  if (atom === null) return null;

  const post = (path: string, body: unknown, timeoutMs?: number) =>
    apiFetch(
      `/api/profile/interview/${path}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      fetch,
      timeoutMs,
    );

  // Runs one step, showing what went wrong in words. Returns false when it stopped.
  async function step(run: () => Promise<boolean>) {
    setBusy(true);
    setMessages([]);
    try {
      await run();
    } catch (error) {
      setMessages([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(false);
    }
  }

  // Sends the answers not yet saved, in order, opening the interview first if needed.
  async function saveAnswers(): Promise<string | null> {
    const { send, problem } = unsaved(view, typed);
    if (problem !== null) {
      setMessages([problem]);
      return null;
    }
    let id = interviewId;
    if (id === null) {
      const res = await post("start", { atomId: atom?.id });
      const body = (await res.json().catch(() => ({}))) as {
        interviewId?: unknown;
        error?: unknown;
      };
      if (!res.ok || typeof body.interviewId !== "string") {
        setMessages([stepProblem(res.status, body)]);
        return null;
      }
      id = body.interviewId;
      setInterviewId(id);
    }
    for (const { position, answer } of send) {
      const res = await post("answer", { interviewId: id, position, answer });
      if (!res.ok) {
        setMessages([stepProblem(res.status, await res.json().catch(() => ({})))]);
        router.refresh();
        return null;
      }
    }
    return id;
  }

  // Asks for a draft and shows what came back.
  async function draftStory(id: string): Promise<boolean> {
    const res = await post("draft", { interviewId: id }, STORY_TIMEOUT_MS);
    const json: unknown = await res.json().catch(() => ({}));
    const parsed = res.ok ? DraftResult.safeParse(json) : null;
    if (parsed === null || !parsed.success) {
      setMessages([stepProblem(res.status, (json ?? {}) as { error?: unknown })]);
      return false;
    }
    const result = parsed.data;
    if (result.kind === "draft") {
      setFollowUps(null);
      setDraft(result.draft);
    } else if (result.kind === "follow_ups") {
      setDraft(null);
      setFollowUps(result.followUps);
    } else {
      setDraft(null);
      setMessages(rejectedLines(result.reason, result.parts));
    }
    return true;
  }

  const answerAndDraft = () =>
    step(async () => {
      const id = await saveAnswers();
      if (id === null) return false;
      return draftStory(id);
    });

  const answerFollowUpsAndDraft = () =>
    step(async () => {
      if (interviewId === null || followUps === null) return false;
      for (const f of followUps) {
        const answer = (typed[f.position] ?? "").trim();
        if (answer.length > MAX_ANSWER) {
          setMessages([`Use at most ${MAX_ANSWER} letters for each answer.`]);
          return false;
        }
        const res = await post("answer", { interviewId, position: f.position, answer });
        if (!res.ok) {
          setMessages([stepProblem(res.status, await res.json().catch(() => ({})))]);
          return false;
        }
      }
      return draftStory(interviewId);
    });

  const keep = () =>
    step(async () => {
      if (interviewId === null || draft === null) return false;
      const res = await post("approve", { interviewId, draftId: draft.draftId });
      const body = (await res.json().catch(() => ({}))) as {
        careerDnaLater?: unknown;
        error?: unknown;
      };
      if (!res.ok) {
        setMessages([stepProblem(res.status, body)]);
        if (res.status === 409) router.refresh();
        return false;
      }
      setMessages(savedLines(body.careerDnaLater === true));
      router.refresh();
      return true;
    });

  const skip = () =>
    step(async () => {
      if (interviewId === null) return false;
      const res = await post("skip", { interviewId });
      if (!res.ok) {
        setMessages([stepProblem(res.status, await res.json().catch(() => ({})))]);
        return false;
      }
      setMessages(["Skipped. Your answers are kept. Here is the next line."]);
      router.refresh();
      return true;
    });

  const rows = scriptRows(view);
  const done = scriptDone(view);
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
              {draft[part].quotes.map((quote) => (
                <p key={quote} className="muted">
                  From your answer: "{quote}"
                </p>
              ))}
            </div>
          ))}
          {tagWords(draft.competencies).length > 0 ? (
            <p className="muted">It shows: {tagWords(draft.competencies).join(", ")}</p>
          ) : null}
          <div className="form-actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void keep()}>
              Keep this story
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void step(async () => (interviewId === null ? false : draftStory(interviewId)))
              }
            >
              {busy ? "Working…" : "Draft again"}
            </button>
            <button type="button" disabled={busy} onClick={() => void skip()}>
              Skip this line
            </button>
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
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Writing your story…" : "Save and draft my story"}
            </button>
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
          {rows.map((row) => (
            <div key={row.position}>
              <label htmlFor={`answer-${row.position}`}>{row.label}</label>
              {row.answer !== null ? (
                // Saved answers stay as they are: the first answer counts.
                <p id={`answer-${row.position}`}>
                  {row.answer === "" ? "(left empty)" : row.answer}
                </p>
              ) : (
                <textarea
                  id={`answer-${row.position}`}
                  className="field"
                  rows={4}
                  maxLength={MAX_ANSWER}
                  value={typed[row.position] ?? ""}
                  onChange={(e) => setTyped({ ...typed, [row.position]: e.target.value })}
                />
              )}
            </div>
          ))}
          {answeredFollowUps(view).map((q) => (
            <div key={q.position}>
              <p className="muted">{q.question}</p>
              <p>{q.answer === "" ? "(left empty)" : q.answer}</p>
            </div>
          ))}
          <div className="form-actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Writing your story…" : done ? "Draft my story" : "Save and draft my story"}
            </button>
            {interviewId !== null ? (
              <button type="button" disabled={busy} onClick={() => void skip()}>
                Skip this line
              </button>
            ) : null}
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
