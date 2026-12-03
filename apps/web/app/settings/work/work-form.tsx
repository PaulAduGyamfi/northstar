"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { REACH_FAILED } from "../../../src/plain-words";
import {
  blankEntry,
  type EntryForm,
  entryForm,
  entryProblem,
  MAX_ENTRIES,
  MAX_LINES,
  type StoredEntry,
  workBody,
  workSaveWords,
} from "../../../src/work-settings";

// "Work since your last job" (NS-324 slice 2a): one card per project or course, Add and Remove,
// and one Save for the whole list. It goes only through the API's session endpoint, which checks
// the list with the same parser as `profile work set`.
export function WorkForm({ entries }: { entries: StoredEntry[] }) {
  const router = useRouter();
  const [cards, setCards] = useState<EntryForm[]>(() =>
    entries.length === 0 ? [blankEntry()] : entries.map(entryForm),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const update = (i: number, change: Partial<EntryForm>) =>
    setCards(cards.map((c, j) => (j === i ? { ...c, ...change } : c)));
  const text =
    (i: number, field: Exclude<keyof EntryForm, "lines">) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      update(i, { [field]: e.target.value });
  const setLine = (i: number, l: number, value: string) =>
    update(i, { lines: (cards[i]?.lines ?? []).map((x, k) => (k === l ? value : x)) });

  async function save() {
    if (cards.length === 0) {
      setMessage("Add at least one project or course, then save.");
      return;
    }
    // The first card to fix, in plain words; nothing is sent until every card is ready.
    for (const [i, c] of cards.entries()) {
      const problem = entryProblem(c);
      if (problem !== null) {
        setMessage(`Card ${i + 1}: ${problem}`);
        return;
      }
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/profile/work", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: workBody(cards),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessage(workSaveWords(res.status, body));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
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
      {cards.map((c, i) => {
        const id = (field: string) => `work-${i}-${field}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: cards are only added at the end or removed.
          <fieldset key={i} className="card">
            <legend>{c.title.trim() === "" ? `Card ${i + 1}` : c.title}</legend>
            <label htmlFor={id("title")}>Name of the project or course</label>
            <input
              id={id("title")}
              className="field"
              value={c.title}
              onChange={text(i, "title")}
              required
            />
            <label htmlFor={id("start")}>Month you started</label>
            <input
              id={id("start")}
              className="field"
              type="month"
              value={c.start}
              onChange={text(i, "start")}
            />
            <label htmlFor={id("end")}>Month you finished (leave it empty if you still are)</label>
            <input
              id={id("end")}
              className="field"
              type="month"
              value={c.end}
              onChange={text(i, "end")}
            />
            <label htmlFor={id("link")}>A link to it (you can leave this empty)</label>
            <input
              id={id("link")}
              className="field"
              type="url"
              value={c.link}
              onChange={text(i, "link")}
            />
            <fieldset>
              <legend>What you did, one thing a line</legend>
              {c.lines.map((line, l) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end or removed.
                <div key={l}>
                  <label htmlFor={id(`line-${l}`)}>Line {l + 1}</label>
                  <input
                    id={id(`line-${l}`)}
                    className="field"
                    value={line}
                    onChange={(e) => setLine(i, l, e.target.value)}
                  />
                  {c.lines.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => update(i, { lines: c.lines.filter((_, k) => k !== l) })}
                    >
                      Remove line {l + 1}
                    </button>
                  ) : null}
                </div>
              ))}
              {c.lines.length < MAX_LINES ? (
                <button type="button" onClick={() => update(i, { lines: [...c.lines, ""] })}>
                  Add a line
                </button>
              ) : null}
            </fieldset>
            <button type="button" onClick={() => setCards(cards.filter((_, j) => j !== i))}>
              Remove {c.title.trim() === "" ? `card ${i + 1}` : c.title}
            </button>
          </fieldset>
        );
      })}
      {cards.length < MAX_ENTRIES ? (
        <button type="button" onClick={() => setCards([...cards, blankEntry()])}>
          Add a project or course
        </button>
      ) : null}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </form>
  );
}
