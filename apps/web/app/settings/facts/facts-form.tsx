"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  blankPosition,
  factsBody,
  factsSaveWords,
  MAX_POSITIONS,
  monthOf,
  type PositionForm,
  pickMonth,
  positionForm,
  positionProblem,
  type StoredPosition,
} from "../../../src/facts-settings";
import { REACH_FAILED } from "../../../src/plain-words";

// "Your past jobs" (NS-324 slice 2b): one card per job, Add and Remove, and one Save for the whole
// record. It goes only through the API's session endpoint, which checks the record with the same
// parser as `profile facts set`.
export function FactsForm({ positions }: { positions: StoredPosition[] }) {
  const router = useRouter();
  const [cards, setCards] = useState<PositionForm[]>(() =>
    positions.length === 0 ? [blankPosition()] : positions.map(positionForm),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const update = (i: number, change: Partial<PositionForm>) =>
    setCards(cards.map((c, j) => (j === i ? { ...c, ...change } : c)));

  async function save() {
    if (cards.length === 0) {
      setMessage("Add at least one job, then save.");
      return;
    }
    // The first card to fix, in plain words; nothing is sent until every card is ready.
    for (const [i, c] of cards.entries()) {
      const problem = positionProblem(c);
      if (problem !== null) {
        setMessage(`Job ${i + 1}: ${problem}`);
        return;
      }
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/profile/facts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: factsBody(cards),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessage(factsSaveWords(res.status, body));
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
        const id = (field: string) => `job-${i}-${field}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: cards are only added at the end or removed.
          <fieldset key={i} className="card">
            <legend>{c.employer.trim() === "" ? `Job ${i + 1}` : c.employer}</legend>
            <label htmlFor={id("employer")}>Company</label>
            <input
              id={id("employer")}
              className="field"
              value={c.employer}
              onChange={(e) => update(i, { employer: e.target.value })}
            />
            <label htmlFor={id("title")}>Your job title there</label>
            <input
              id={id("title")}
              className="field"
              value={c.title}
              onChange={(e) => update(i, { title: e.target.value })}
            />
            <label htmlFor={id("start")}>Month you started</label>
            <input
              id={id("start")}
              className="field"
              type="month"
              value={monthOf(c.start)}
              onChange={(e) => update(i, { start: pickMonth(c.start, e.target.value) })}
            />
            {/* Each in its own block, so the next label starts on its own line. */}
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={c.current}
                  onChange={(e) => update(i, { current: e.target.checked })}
                />
                I still work here
              </label>
            </div>
            {c.current ? null : (
              <div>
                <label htmlFor={id("end")}>Month you left</label>
                <input
                  id={id("end")}
                  className="field"
                  type="month"
                  value={monthOf(c.end)}
                  onChange={(e) => update(i, { end: pickMonth(c.end, e.target.value) })}
                />
              </div>
            )}
            <button type="button" onClick={() => setCards(cards.filter((_, j) => j !== i))}>
              Remove {c.employer.trim() === "" ? `job ${i + 1}` : c.employer}
            </button>
          </fieldset>
        );
      })}
      {cards.length < MAX_POSITIONS ? (
        <button type="button" onClick={() => setCards([...cards, blankPosition()])}>
          Add a job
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
