"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  blankTrack,
  MAX_MILESTONES,
  MAX_TRACKS,
  refusedCard,
  STATUS_CHOICES,
  type StoredTrack,
  type TrackForm,
  TYPE_CHOICES,
  trackForm,
  trackProblem,
  trackSummary,
  tracksBody,
  tracksSaveWords,
} from "../../../src/grow-tracks";
import { REACH_FAILED } from "../../../src/plain-words";

// "Your skills and projects" (NS-324 slice 1): one card per skill or project, Add and Remove,
// and one Save for the whole list. Since NS-328 slice 4i each card is folded behind its name, so
// the page is a short list; a new card, or one Save finds a problem in, opens by itself. It goes only through the API's session endpoint, which checks
// the list with the same parser as `profile growth tracks set`.
export function TracksForm({ tracks }: { tracks: StoredTrack[] }) {
  const router = useRouter();
  const [cards, setCards] = useState<TrackForm[]>(() => tracks.map(trackForm));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Which cards are open, by place. Removing a card closes the rest, so a place never points at
  // the wrong card.
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const setCardOpen = (i: number, isOpen: boolean) =>
    setOpen((now) => {
      if (now.has(i) === isOpen) return now;
      const next = new Set(now);
      if (isOpen) next.add(i);
      else next.delete(i);
      return next;
    });

  const update = (i: number, change: Partial<TrackForm>) =>
    setCards(cards.map((c, j) => (j === i ? { ...c, ...change } : c)));
  const text =
    (i: number, field: Exclude<keyof TrackForm, "key" | "milestones" | "type" | "status">) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      update(i, { [field]: e.target.value });
  const setStep = (i: number, s: number, change: Partial<TrackForm["milestones"][number]>) =>
    update(i, {
      milestones: (cards[i]?.milestones ?? []).map((m, k) => (k === s ? { ...m, ...change } : m)),
    });

  async function save() {
    // The first card to fix, in plain words; nothing is sent until every card is ready.
    for (const [i, c] of cards.entries()) {
      const problem = trackProblem(c);
      if (problem !== null) {
        setCardOpen(i, true);
        setMessage(`Card ${i + 1}: ${problem}`);
        return;
      }
    }
    if (cards.length === 0) {
      setMessage("Add at least one skill or project, then save.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/growth/tracks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: tracksBody(cards),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessage(tracksSaveWords(res.status, body));
      const refused = refusedCard(res.status, body);
      if (refused !== null) setCardOpen(refused, true);
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    // No browser check: a field it refused inside a folded card would stop Save with nothing on
    // screen. `trackProblem` checks the same limits and opens the card it names (NS-328 slice 4i).
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {cards.map((c, i) => {
        const id = (field: string) => `track-${i}-${field}`;
        return (
          // A card's place is its key: keys are hidden, and a new card has none yet.
          <details
            // biome-ignore lint/suspicious/noArrayIndexKey: cards are only added at the end or removed.
            key={i}
            className="card fold track-card"
            open={open.has(i)}
            onToggle={(e) => setCardOpen(i, e.currentTarget.open)}
          >
            <summary>{trackSummary(c, i)}</summary>
            <fieldset>
              <legend>{c.name.trim() === "" ? `Card ${i + 1}` : c.name}</legend>
              <label htmlFor={id("name")}>Name</label>
              <input id={id("name")} className="field" value={c.name} onChange={text(i, "name")} />
              <label htmlFor={id("type")}>What it is</label>
              <select
                id={id("type")}
                className="field"
                value={c.type}
                onChange={(e) => update(i, { type: e.target.value as TrackForm["type"] })}
              >
                {TYPE_CHOICES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <label htmlFor={id("status")}>Right now</label>
              <select
                id={id("status")}
                className="field"
                value={c.status}
                onChange={(e) => update(i, { status: e.target.value as TrackForm["status"] })}
              >
                {STATUS_CHOICES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <label htmlFor={id("priority")}>
                How much it matters, from 1 to 5 (5 matters most)
              </label>
              <input
                id={id("priority")}
                className="field"
                type="number"
                min={1}
                max={5}
                step={1}
                value={c.priority}
                onChange={text(i, "priority")}
              />
              <label htmlFor={id("target")}>
                Day you want it done by (you can leave this empty)
              </label>
              <input
                id={id("target")}
                className="field"
                type="date"
                value={c.target}
                onChange={text(i, "target")}
              />
              <label htmlFor={id("untouched")}>
                Remind me after this many days without working on it
              </label>
              <input
                id={id("untouched")}
                className="field"
                type="number"
                min={1}
                max={365}
                step={1}
                value={c.untouchedDays}
                onChange={text(i, "untouchedDays")}
              />
              <label htmlFor={id("next")}>Your next step (you can leave this empty)</label>
              <input
                id={id("next")}
                className="field"
                value={c.nextTitle}
                onChange={text(i, "nextTitle")}
              />
              <label htmlFor={id("next-minutes")}>Minutes the next step takes</label>
              <input
                id={id("next-minutes")}
                className="field"
                type="number"
                min={1}
                step={1}
                value={c.nextMinutes}
                onChange={text(i, "nextMinutes")}
              />
              <label htmlFor={id("goal")}>Your goal (you can leave this empty)</label>
              <input id={id("goal")} className="field" value={c.goal} onChange={text(i, "goal")} />
              <label htmlFor={id("done-when")}>You're done when (you can leave this empty)</label>
              <input
                id={id("done-when")}
                className="field"
                value={c.doneWhen}
                onChange={text(i, "doneWhen")}
              />
              <fieldset>
                <legend>Steps along the way</legend>
                {c.milestones.map((m, s) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: steps are only added at the end or removed.
                  <div key={s}>
                    <label htmlFor={id(`step-${s}`)}>Step {s + 1}</label>
                    <input
                      id={id(`step-${s}`)}
                      className="field"
                      value={m.title}
                      onChange={(e) => setStep(i, s, { title: e.target.value })}
                    />
                    <label htmlFor={id(`step-${s}-done`)}>Day you finished it (if you have)</label>
                    <input
                      id={id(`step-${s}-done`)}
                      className="field"
                      type="date"
                      value={m.doneOn}
                      onChange={(e) => setStep(i, s, { doneOn: e.target.value })}
                    />
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        update(i, { milestones: c.milestones.filter((_, k) => k !== s) })
                      }
                    >
                      Remove step {s + 1}
                    </button>
                  </div>
                ))}
                {c.milestones.length < MAX_MILESTONES ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      update(i, { milestones: [...c.milestones, { title: "", doneOn: "" }] })
                    }
                  >
                    Add a step
                  </button>
                ) : null}
              </fieldset>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setCards(cards.filter((_, j) => j !== i));
                  setOpen(new Set());
                }}
              >
                Remove {c.name.trim() === "" ? `card ${i + 1}` : c.name}
              </button>
            </fieldset>
          </details>
        );
      })}
      {cards.length < MAX_TRACKS ? (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setCardOpen(cards.length, true);
            setCards([...cards, blankTrack()]);
          }}
        >
          Add a skill or project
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
