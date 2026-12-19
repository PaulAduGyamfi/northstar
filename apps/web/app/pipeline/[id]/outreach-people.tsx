"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  addBody,
  addProblem,
  addWords,
  DRAFT_LABEL,
  DRAFT_TIMED_OUT,
  DRAFT_TIMEOUT_MS,
  draftedHref,
  draftedRequest,
  draftWords,
  FOLLOW_UP_LABEL,
  FORGET_WARNING,
  followUpWords,
  forgetWords,
  OPT_OUT_WARNING,
  OUTCOME_BUTTONS,
  OUTCOME_WARNING,
  OUTCOMES,
  type Outcome,
  optOutWords,
  outcomeLines,
  outcomeWords,
  PEOPLE_HEADING,
  PEOPLE_INTRO,
  ROLE_WORDS,
  ROLES,
  type Role,
  type Target,
  targetLines,
} from "../../../src/outreach";

// "People to write to" (NS-538 slice 4b-2, ADR-0085): the people Paul picked at this application's
// company, with each address's label, and a form to add one. The form sends only an address Paul
// typed himself (`paul`): a guess is built and checked by the server, never claimed here.
export function OutreachPeople({
  applicationId,
  targets,
  ended,
  canDraft,
  outcomes,
}: {
  applicationId: string;
  targets: Target[];
  // The application ended: people can still be opted out or forgotten, but none added.
  ended: boolean;
  // The API drafts notes (slice 4b-4): only then is "Draft a note" offered.
  canDraft: boolean;
  // What Paul recorded came of writing to each person (slice 4c-1), by target id.
  outcomes: Record<string, Outcome[]>;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The drafted note's place in To approve, after a good "Draft a note".
  const [draftedAt, setDraftedAt] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  const [confirmOptOut, setConfirmOptOut] = useState<string | null>(null);
  // An outcome asks once more before it is saved: it can't be taken back.
  const [confirmOutcome, setConfirmOutcome] = useState<{ id: string; outcome: Outcome } | null>(
    null,
  );
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    role: "hiring_manager" as Role,
    email: "",
  });

  async function post(
    path: string,
    body: unknown,
    words: (code: string | null) => string,
    timeoutMs?: number,
  ) {
    setBusy(true);
    setMessage(null);
    setDraftedAt(null);
    try {
      const res = await apiFetch(
        path,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        fetch,
        timeoutMs,
      );
      const reply = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const code = res.ok
        ? typeof reply?.result === "string"
          ? reply.result
          : reply?.forgotten === true
            ? "forgotten"
            : draftedRequest(res.ok, reply) !== null
              ? "drafted"
              : "added"
        : typeof reply?.error === "string"
          ? reply.error
          : null;
      setMessage(words(code));
      const drafted = draftedRequest(res.ok, reply);
      if (drafted !== null) setDraftedAt(draftedHref(drafted));
      if (res.ok) router.refresh();
      return res.ok;
    } catch (caught) {
      // A draft that ran out of time may still be filed: say where it would show.
      const timedOut = words === draftWords ? DRAFT_TIMED_OUT : TIMED_OUT_MESSAGE;
      setMessage(isTimeout(caught) ? timedOut : words(null));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    const problem = addProblem(form);
    if (problem) {
      setMessage(problem);
      return;
    }
    const ok = await post("/api/outreach/targets", addBody(applicationId, form), addWords);
    if (ok) setForm({ firstName: "", lastName: "", role: "hiring_manager", email: "" });
  }

  return (
    <section className="detail-section" aria-labelledby="outreach-people">
      <h2 id="outreach-people">{PEOPLE_HEADING}</h2>
      <p className="muted">{PEOPLE_INTRO}</p>
      {targets.length > 0 ? (
        <ul className="row-list">
          {targets.map((t) => (
            <li key={t.id}>
              <p>
                {t.firstName} {t.lastName}
              </p>
              {[...targetLines(t), ...outcomeLines(outcomes[t.id] ?? [])].map((line) => (
                <p key={line} className="muted">
                  {line}
                </p>
              ))}
              <div className="preview-actions">
                {confirmOutcome?.id === t.id ? (
                  <>
                    <span role="status">
                      {OUTCOME_BUTTONS[confirmOutcome.outcome]}. {OUTCOME_WARNING}
                    </span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        const chosen = confirmOutcome.outcome;
                        setConfirmOutcome(null);
                        void post(
                          "/api/outreach/outcome",
                          { targetId: t.id, outcome: chosen },
                          outcomeWords,
                        );
                      }}
                    >
                      Yes, save it
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setConfirmOutcome(null)}
                    >
                      Go back
                    </button>
                  </>
                ) : (
                  OUTCOMES.filter((o) => !(outcomes[t.id] ?? []).includes(o)).map((o) => (
                    <button
                      key={o}
                      type="button"
                      className="secondary"
                      disabled={busy}
                      aria-label={`${OUTCOME_BUTTONS[o]}: ${t.firstName} ${t.lastName}`}
                      onClick={() => setConfirmOutcome({ id: t.id, outcome: o })}
                    >
                      {OUTCOME_BUTTONS[o]}
                    </button>
                  ))
                )}
              </div>
              <div className="preview-actions">
                {canDraft && !ended && !t.optedOut ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    aria-label={`${DRAFT_LABEL} to ${t.firstName} ${t.lastName}`}
                    onClick={() =>
                      void post(
                        "/api/outreach/draft",
                        { targetId: t.id },
                        draftWords,
                        DRAFT_TIMEOUT_MS,
                      )
                    }
                  >
                    {DRAFT_LABEL}
                  </button>
                ) : null}
                {!ended && !t.optedOut ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    aria-label={`${FOLLOW_UP_LABEL} to ${t.firstName} ${t.lastName}`}
                    onClick={() =>
                      void post("/api/outreach/follow-up", { targetId: t.id }, followUpWords)
                    }
                  >
                    {FOLLOW_UP_LABEL}
                  </button>
                ) : null}
                {!t.optedOut && confirmOptOut === t.id ? (
                  <>
                    <span role="status">{OPT_OUT_WARNING}</span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        setConfirmOptOut(null);
                        void post("/api/outreach/opt-out", { targetId: t.id }, optOutWords);
                      }}
                    >
                      Yes, they asked
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setConfirmOptOut(null)}
                    >
                      Go back
                    </button>
                  </>
                ) : !t.optedOut ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => setConfirmOptOut(t.id)}
                  >
                    They asked not to be written to
                  </button>
                ) : null}
                {confirmForget === t.id ? (
                  <>
                    <span role="status">{FORGET_WARNING}</span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        setConfirmForget(null);
                        void post("/api/outreach/forget", { targetId: t.id }, forgetWords);
                      }}
                    >
                      Yes, forget them
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setConfirmForget(null)}
                    >
                      Keep them
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => setConfirmForget(t.id)}
                  >
                    Forget them
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {!ended ? (
        <form className="filters" onSubmit={(e) => void add(e)}>
          <label>
            First name
            <input
              value={form.firstName}
              maxLength={200}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
            />
          </label>
          <label>
            Last name
            <input
              value={form.lastName}
              maxLength={200}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
            />
          </label>
          <label>
            Who they are
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_WORDS[r]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Their email address
            <input
              type="email"
              value={form.email}
              maxLength={254}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </label>
          <button type="submit" className="secondary" disabled={busy}>
            Add this person
          </button>
        </form>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {draftedAt ? (
        <a className="link-arrow" href={draftedAt}>
          See it in To approve
        </a>
      ) : null}
    </section>
  );
}
