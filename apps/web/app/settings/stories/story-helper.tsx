"use client";

import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { answerLimit } from "../../../src/typed-answer";
import styles from "./story-helper.module.css";

type Props = {
  question?: string;
  maxLength?: number | null;
  disabled?: boolean;
  onUse?: (draft: string) => void;
  onDone?: () => void;
};
export function canUseStory({
  question,
  maxLength,
  options,
}: {
  question: string;
  maxLength: number | null;
  options?: readonly string[] | undefined;
}) {
  if (options?.length || (maxLength !== null && maxLength < 60)) return false;
  if (
    /\b(sponsor(?:ship)?|visa|authorization|authorised|authorized|age|gender|race|ethnicity|demographic|disability|religion|veteran|salary|compensation|pay range|pronouns|url|linkedin|email|phone|address|consent|criminal|conflict of interest|years of experience|how many years)\b/i.test(
      question,
    )
  )
    return false;
  return /\b(describe|share (?:a|an|your)|tell (?:us|me) (?:more )?about|walk (?:us|me) through|example of|why [a-z]+|what (?:draws|interests|makes|motivates|excites|attracts|experience)|in a few sentences|how (?:did|have|would) you|proud of|greatest achievement|most challenging)\b/i.test(
    question,
  );
}

export function StoryHelper(props: Props) {
  const [open, setOpen] = useState(!props.onUse);
  const id = useId();
  return (
    <>
      {props.onUse ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          disabled={props.disabled}
        >
          {open ? "Close writing help" : "Help me write this"}
        </button>
      ) : null}
      <div id={id} hidden={!open}>
        {open ? <StoryEditor {...props} onClose={() => setOpen(false)} /> : null}
      </div>
    </>
  );
}
const Sources = z.object({
  sources: z.array(z.object({ id: z.uuid(), text: z.string(), kind: z.enum(["story", "atom"]) })),
});
type Source = z.infer<typeof Sources>["sources"][number];
const roles = {
  ownership: "I owned this work.",
  collaboration: "I worked with others.",
  leadership: "I led the team.",
  learning: "I learned a new skill.",
} as const;
type Role = keyof typeof roles;
const interview = "/api/profile/interview";
const sentence = (raw: string) => raw.trim().replace(/([^.!?])$/, "$1.");

function StoryEditor({
  onUse,
  onDone,
  onClose,
  question,
  maxLength,
  disabled,
}: Props & { onClose: () => void }) {
  const [reload, setReload] = useState(0);
  const [stale, setStale] = useState(false);
  const [sources, setSources] = useState<Source[] | null>(null);

  const [sourceId, setSourceId] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [contribution, setContribution] = useState("");
  const [outcome, setOutcome] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [showOutcome, setShowOutcome] = useState(false);
  const [saved, setSaved] = useState(false);
  const isJob = !!onUse;
  const limit = answerLimit(maxLength ?? null);
  // Closing the helper or a job becoming stale cancels any delayed insertion.
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    if (disabled) pending.current?.abort();
    return () => pending.current?.abort();
  }, [disabled]);

  useEffect(() => {
    const controller = new AbortController();
    setSources(null);
    setMessage("");
    void apiFetch(`${interview}/sources`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const data = Sources.parse(await res.json());
        if (!controller.signal.aborted) {
          const choices = data.sources.filter((item) => isJob || item.kind !== "story");
          setSources(choices);
          setSourceId((previous) =>
            choices.some((item) => item.id === previous) ? previous : (choices[0]?.id ?? ""),
          );
          if (reload && choices.length)
            setMessage("Check the resume line and your notes before continuing.");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("We could not load your resume. Try again.");
      });
    return () => controller.abort();
  }, [isJob, reload]);

  function refreshSources() {
    setRemember(false);
    setRole(null);
    setStale(false);
    setReload((count) => count + 1);
  }

  const source = sources?.find((item) => item.id === sourceId);
  if (!source)
    return (
      <p role="status">
        {message ? (
          <>
            {message}{" "}
            <button type="button" onClick={refreshSources}>
              Try again
            </button>
          </>
        ) : sources ? (
          <>
            Add your resume to start a story. <a href="/settings/resume">Go to resume</a>
          </>
        ) : (
          "Loading your work…"
        )}
      </p>
    );
  const fresh = source.kind !== "story";
  const wantsSave = !isJob || remember;
  const hasDetail = contribution.trim().length > 0;
  const factsReady = role !== null && hasDetail;
  const opening = role ? roles[role] : "";
  const plain = [sentence(source.text), opening, sentence(contribution), sentence(outcome)]
    .filter(Boolean)
    .join(" ");
  const preview = draft ?? plain;
  const tooLong = preview.trim().length > limit;
  const askOutcome =
    showOutcome ||
    !!outcome ||
    (hasDetail &&
      !/\d|\b(?:cut|reduced|saved|improved|grew|increased|faster|slower|less|more)\b/i.test(
        source.text,
      ));
  function changed() {
    setDraft(null);
    setMessage("");
    setSaved(false);
  }
  function pick(id: string) {
    changed();
    setStale(false);
    setRemember(false);
    setSourceId(id);
    setRole(null);
    setContribution("");
    setOutcome("");
    setShowOutcome(false);
  }

  async function act(action: "suggest" | "finish") {
    if (disabled || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage("");
    try {
      if (action === "suggest" || wantsSave) {
        const data =
          action === "suggest"
            ? {
                sourceId,
                contribution: [opening, contribution.trim()]
                  .filter(Boolean)
                  .join(" ")
                  .slice(0, 1000),
                outcome,
                question: question ?? "Describe a project, your part in it and what changed.",
                limit,
              }
            : { sourceId, role, contribution, outcome, remember: true };
        const path = action === "suggest" ? "suggest" : "remember";
        const res = await apiFetch(
          `${interview}/${path}`,
          {
            method: "POST",
            signal: controller.signal,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(data),
          },
          fetch,
          130000,
        );
        const result = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setStale(result.error === "changed");
          setMessage(
            result.error === "open"
              ? "You started a longer story for this line. Finish it in Your stories or pick a new line."
              : result.error === "changed"
                ? "This resume line changed. Your notes are still here."
                : "We could not finish that step. Your notes are still here.",
          );
          return;
        }
        if (action === "suggest") {
          if (result.kind === "draft" && typeof result.text === "string") {
            setDraft(result.text);
            setMessage("AI draft ready. Check each detail before you use it.");
          } else if (result.kind === "follow_up") {
            setShowOutcome(true);
            setMessage(
              outcome
                ? "Add one detail about how you did the work."
                : "What changed because of your work? A few words will do.",
            );
          } else {
            setMessage(
              result.kind === "off"
                ? "AI drafts are off or at the daily limit. You can edit the text below."
                : "We could not check a draft against your notes. You can edit the text below.",
            );
          }
          return;
        }
        if (result.status !== "saved") throw Error();
        setSaved(true);
        onDone?.();
      }
      if (onUse) {
        onUse(preview.trim());
        onClose();
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(
        isTimeout(error)
          ? TIMED_OUT_MESSAGE
          : "We could not reach Northstar. Your notes are still here.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (saved && !isJob)
    return (
      <div className={styles.stack}>
        <p role="status">Saved for future drafts.</p>
        <button type="button" onClick={() => pick(sourceId)}>
          Add a new story
        </button>
      </div>
    );
  const status = (
    <div role="status">
      {busy ? "Working on it…" : message}
      {stale && !busy ? (
        <button type="button" onClick={refreshSources}>
          Refresh resume
        </button>
      ) : null}
    </div>
  );
  const previewSection = (
    <>
      <div className={styles.row}>
        <button type="button" onClick={() => void act("suggest")}>
          Draft with AI
        </button>
        <span className="muted">Uses your source and notes.</span>
      </div>
      {isJob ? status : null}
      <label>
        Suggested answer
        <textarea
          className="field"
          rows={4}
          value={preview}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {tooLong ? (
        <p className="error">Shorten your answer by {preview.trim().length - limit} characters.</p>
      ) : null}
    </>
  );
  return (
    <fieldset className={styles.stack} disabled={busy || disabled} aria-busy={busy}>
      <legend>{isJob ? "Start from your work" : "A quick work story"}</legend>
      <div className={styles.source}>
        <label>
          {isJob ? "Pick a story or resume line" : "Pick a line from your resume"}
          <select className="field" value={sourceId} onChange={(e) => pick(e.target.value)}>
            {sources?.map((s, i) => (
              <option key={s.id} value={s.id}>
                {i + 1}. {s.kind === "story" ? "Story · " : ""}
                {s.text.length > 80 ? `${s.text.slice(0, 80)}…` : s.text}
              </option>
            ))}
          </select>
        </label>
        <p>{source.text}</p>
      </div>
      {fresh ? (
        <div>
          <strong>What part was yours?</strong>
          <div className={styles.row}>
            {(Object.keys(roles) as Role[]).map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={role === key}
                onClick={() => {
                  changed();
                  setRole(key === role ? null : key);
                }}
              >
                {roles[key]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <label>
        {fresh
          ? "What did you do? A few words will do."
          : "Add a detail for this job, if you like."}
        <textarea
          className="field"
          value={contribution}
          maxLength={950}
          rows={2}
          onChange={(e) => {
            changed();
            setContribution(e.target.value);
          }}
        />
      </label>
      {askOutcome ? (
        <label>
          What changed? (optional)
          <textarea
            className="field"
            value={outcome}
            maxLength={600}
            rows={2}
            onChange={(e) => {
              changed();
              setOutcome(e.target.value);
            }}
          />
        </label>
      ) : (
        <button className="quiet" type="button" onClick={() => setShowOutcome(true)}>
          Add a result
        </button>
      )}
      {isJob ? (
        previewSection
      ) : factsReady ? (
        <details>
          <summary>See a sample answer</summary>
          {previewSection}
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(preview);
                setMessage("Answer copied.");
              } catch {
                setMessage("Select the answer to copy it.");
              }
            }}
          >
            Copy answer
          </button>
        </details>
      ) : null}
      {!isJob ? status : null}
      {fresh ? (
        <p className="muted">
          If you save these facts, we keep the resume line, role and notes. Edits to the answer stay
          separate.
        </p>
      ) : null}
      {fresh && isJob ? (
        <label>
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Remember these facts for future drafts
        </label>
      ) : null}
      {wantsSave && !factsReady ? (
        <p className="muted">
          Pick your role and add a few words about your part to save these facts.
        </p>
      ) : null}
      <div className={styles.row}>
        <button
          className="primary"
          type="button"
          disabled={(wantsSave && !factsReady) || (isJob && (!preview.trim() || tooLong))}
          onClick={() => void act("finish")}
        >
          {isJob ? "Use for this job" : "Save facts for future drafts"}
        </button>
        {isJob ? <span className="muted">Review the answer before you save it.</span> : null}
      </div>
    </fieldset>
  );
}
