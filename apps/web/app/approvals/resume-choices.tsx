"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  CHOICES_INTRO,
  CHOICES_SUMMARY,
  ChoicesBody,
  LINES_HEADING,
  type LineState,
  parseSaveReply,
  resultWords,
  SAVE_BUTTON,
  SKILLS_HEADING,
  STATE_WORDS,
  skillLabel,
  WAITING_NOTE,
} from "../../src/resume-choices";

const SAVE_TIMEOUT_MS = 90_000;
export function ResumeChoices({ jobId, onSaved }: { jobId: string; onSaved: () => void }) {
  const [originalOnly, setOriginalOnly] = useState(false);
  const [body, setBody] = useState<ChoicesBody | null>(null);
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read the choices only when Paul opens the section.
  async function load() {
    if (body !== null || busy) return;
    setMessage(null);
    try {
      const res = await apiFetch(`/api/jobs/resume/choices?jobId=${encodeURIComponent(jobId)}`, {
        showProgress: true,
      });
      if (res.status === 409) {
        setOriginalOnly(true);
        return;
      }
      if (res.status === 404) {
        setMessage("Northstar hasn't made a resume for this job yet.");
        return;
      }
      const parsed = res.ok ? ChoicesBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setMessage(
          "Your choices can't be read right now. Nothing is lost. Close this and open it again.",
        );
        return;
      }
      setBody(parsed.data);
      setLines(Object.fromEntries(parsed.data.lines.map((l) => [l.id, l.state])));
      setOff(Object.fromEntries(parsed.data.skills.map((s) => [s.id, s.off])));
    } catch (e) {
      setMessage(isTimeout(e) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar.");
    }
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const ids = (state: LineState) =>
      Object.entries(lines)
        .filter(([, s]) => s === state)
        .map(([id]) => id);
    try {
      const res = await apiFetch(
        "/api/jobs/resume/choices",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jobId,
            keep: ids("keep"),
            leaveOut: ids("leave_out"),
            leaveOffSkills: Object.entries(off)
              .filter(([, v]) => v)
              .map(([id]) => id),
          }),
        },
        fetch,
        SAVE_TIMEOUT_MS,
      );
      const reply = parseSaveReply(await res.json().catch(() => null));
      if (reply && "error" in reply && reply.error === "original_only") {
        setOriginalOnly(true);
        return;
      }
      setMessage(resultWords(reply));
      if (res.ok && reply && "tailoring" in reply && reply.tailoring === "tailored") onSaved();
    } catch (e) {
      setMessage(isTimeout(e) ? TIMED_OUT_MESSAGE : resultWords(null));
    } finally {
      setBusy(false);
    }
  }

  if (originalOnly)
    return (
      <p>
        Tailoring is off. Northstar uses your file as is.{" "}
        <a href="/settings/resume">Change resume settings</a>
      </p>
    );
  return (
    <details
      className="resume-choices"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) void load();
      }}
    >
      <summary>{CHOICES_SUMMARY} · Lines and added skills</summary>
      <p className="muted">
        {body?.preservesLayout
          ? "Keep each edit or go back to your own words. Your file keeps its layout and all your lines."
          : CHOICES_INTRO}
      </p>
      <p className="muted">{WAITING_NOTE}</p>
      {body === null ? null : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {body.skills.length === 0 ? null : (
            <fieldset disabled={busy}>
              <legend>{SKILLS_HEADING}</legend>
              {body.skills.map((s) => (
                <label key={s.id} className="choice-skill">
                  <input
                    type="checkbox"
                    checked={off[s.id] ?? false}
                    onChange={(e) => setOff((o) => ({ ...o, [s.id]: e.target.checked }))}
                  />{" "}
                  {skillLabel(s.name)}
                </label>
              ))}
            </fieldset>
          )}
          {body.preservesLayout ? (
            <fieldset disabled={busy}>
              <legend>Suggested edits</legend>
              {!body.lines.some((l) => l.proposed) && (
                <p>No changes to your wording in this file.</p>
              )}
              {body.lines
                .filter((l) => l.proposed)
                .map((l) => (
                  <div key={l.id} className="card">
                    <p className="muted">Original · {l.text}</p>
                    <p>Suggested · {l.proposed}</p>
                    <button
                      type="button"
                      aria-pressed={lines[l.id] !== "leave_out"}
                      onClick={() => setLines((all) => ({ ...all, [l.id]: "keep" }))}
                    >
                      Keep edit
                    </button>
                    <button
                      type="button"
                      aria-pressed={lines[l.id] === "leave_out"}
                      onClick={() => setLines((all) => ({ ...all, [l.id]: "leave_out" }))}
                    >
                      Use original
                    </button>
                  </div>
                ))}
            </fieldset>
          ) : (
            <fieldset disabled={busy}>
              <legend>{LINES_HEADING}</legend>
              {body.lines.map((l) => (
                <label key={l.id} className="choice-line">
                  <span>{l.text}</span>
                  <select
                    value={lines[l.id] ?? "auto"}
                    onChange={(e) =>
                      setLines((all) => ({ ...all, [l.id]: e.target.value as LineState }))
                    }
                  >
                    {(Object.keys(STATE_WORDS) as LineState[]).map((state) => (
                      <option key={state} value={state}>
                        {STATE_WORDS[state]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          <button
            type="submit"
            disabled={
              busy ||
              (body.preservesLayout && !body.lines.some((l) => l.proposed) && !body.skills.length)
            }
          >
            {SAVE_BUTTON}
          </button>
        </form>
      )}
      <output aria-live="polite">{message}</output>
    </details>
  );
}
