"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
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
} from "../../../src/resume-choices";
import { ResumePreview } from "../../approvals/resume-preview";

// Saving tailors the resume again, which renders PDFs: give it longer than a plain call.
const SAVE_TIMEOUT_MS = 90_000;

// The job page's resume (NS-413): the preview, and Paul's choices for it (slice 2). A save makes
// the preview start over, so "Open the resume" reads the new one.
export function JobResume({ jobId, jobTitle }: { jobId: string; jobTitle: string }) {
  const [version, setVersion] = useState(0);
  return (
    <>
      <ResumePreview
        key={version}
        jobId={jobId}
        missing="Northstar hasn't made a resume for this job yet."
        jobTitle={jobTitle}
      />
      <ResumeChoices jobId={jobId} onSaved={() => setVersion((v) => v + 1)} />
    </>
  );
}

function ResumeChoices({ jobId, onSaved }: { jobId: string; onSaved: () => void }) {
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
      if (res.ok) onSaved();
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
      <summary>{CHOICES_SUMMARY}</summary>
      <p className="muted">{CHOICES_INTRO}</p>
      <p className="muted">{WAITING_NOTE}</p>
      {body === null ? null : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {body.skills.length === 0 ? null : (
            <fieldset>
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
          <fieldset>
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
          <button type="submit" disabled={busy}>
            {SAVE_BUTTON}
          </button>
        </form>
      )}
      <output aria-live="polite">{message}</output>
    </details>
  );
}
