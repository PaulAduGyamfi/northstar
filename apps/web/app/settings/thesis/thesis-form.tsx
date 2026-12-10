"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  DRAFT_TIMED_OUT,
  draftWords,
  initialPicks,
  MAX_THESIS,
  THESIS_DRAFT_TIMEOUT_MS,
  type ThesisDraft,
  type ThesisView,
  thesisProblem,
  thesisSaveWords,
  visiblePicks,
} from "../../../src/thesis-settings";

// "Your one-line summary" (NS-324 slice 2c): Paul writes one sentence and ticks the resume lines
// that back it. It goes only through the API's session endpoint, which checks it with the same
// rule as `profile thesis set`. Since NS-195 "Draft it for me" asks for drafts that pass that same
// check; "Use this one" only fills the form, and Paul still saves it himself.
export function ThesisForm({ view }: { view: ThesisView }) {
  const router = useRouter();
  const [text, setText] = useState(view.current?.text ?? "");
  const [picked, setPicked] = useState<string[]>(() => initialPicks(view));
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<ThesisDraft[]>([]);
  const [drafting, setDrafting] = useState(false);
  const [draftMessages, setDraftMessages] = useState<string[]>([]);

  const toggle = (id: string, on: boolean) =>
    setPicked(on ? [...picked, id] : picked.filter((p) => p !== id));

  async function draft() {
    setDrafting(true);
    setDrafts([]);
    setDraftMessages([]);
    try {
      const res = await apiFetch(
        "/api/profile/thesis/draft",
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
        fetch,
        THESIS_DRAFT_TIMEOUT_MS,
      );
      const body: unknown = await res.json().catch(() => null);
      const answer = draftWords(res.status, body);
      // Only drafts whose lines are on this page: a draft citing a line Paul can't see couldn't
      // be saved anyway.
      setDrafts(
        answer.drafts.filter((d) => visiblePicks(view, d.atomIds).length === d.atomIds.length),
      );
      setDraftMessages(answer.messages);
    } catch (error) {
      setDraftMessages([isTimeout(error) ? DRAFT_TIMED_OUT : REACH_FAILED]);
    } finally {
      setDrafting(false);
    }
  }

  function use(d: ThesisDraft) {
    setText(d.text);
    setPicked([...d.atomIds]);
    setMessages([]);
  }

  async function save() {
    const lines = visiblePicks(view, picked);
    const problem = thesisProblem(text, lines);
    if (problem !== null) {
      setMessages([problem]);
      return;
    }
    setBusy(true);
    setMessages([]);
    try {
      const res = await apiFetch("/api/profile/thesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: text.trim(), atomIds: lines }),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessages(thesisSaveWords(res.status, body));
      if (res.ok || res.status === 409) router.refresh();
    } catch (error) {
      setMessages([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      // Northstar's own words say what to fix, never the browser's.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <section aria-label="Drafts">
        <button type="button" onClick={() => void draft()} disabled={drafting || busy}>
          {drafting ? "Drafting…" : "Draft it for me"}
        </button>
        <div role="status" aria-live="polite">
          {draftMessages.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
        {drafts.map((d, i) => (
          // The server drops repeats; the place keeps keys apart anyway.
          // biome-ignore lint/suspicious/noArrayIndexKey: drafts never reorder while shown
          <div key={`${i}:${d.text}`}>
            <p>{d.text}</p>
            <button type="button" onClick={() => use(d)}>
              Use this one
            </button>
          </div>
        ))}
      </section>
      <label htmlFor="thesis-text">Your summary, in one sentence</label>
      <textarea
        id="thesis-text"
        className="field"
        rows={3}
        maxLength={MAX_THESIS}
        value={text}
        // It wraps so a long line can be read on a phone, but stays one line: Enter or a pasted
        // line break becomes a space.
        onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))}
      />
      <fieldset>
        <legend>Lines from your resume that back it up</legend>
        {view.lines.map((line) => (
          <div key={line.id}>
            <label>
              <input
                type="checkbox"
                checked={picked.includes(line.id)}
                onChange={(e) => toggle(line.id, e.target.checked)}
              />
              {line.text}
            </label>
          </div>
        ))}
      </fieldset>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      <div role="status" aria-live="polite">
        {messages.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
    </form>
  );
}
