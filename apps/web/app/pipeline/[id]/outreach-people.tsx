"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  addProblem,
  addWords,
  FORGET_WARNING,
  forgetWords,
  optOutWords,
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
}: {
  applicationId: string;
  targets: Target[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    role: "hiring_manager" as Role,
    email: "",
  });

  async function post(path: string, body: unknown, words: (code: string | null) => string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const reply = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const code = res.ok
        ? typeof reply?.result === "string"
          ? reply.result
          : reply?.forgotten === true
            ? "forgotten"
            : "added"
        : typeof reply?.error === "string"
          ? reply.error
          : null;
      setMessage(words(code));
      if (res.ok) router.refresh();
      return res.ok;
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : words(null));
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
    const ok = await post(
      "/api/outreach/targets",
      {
        applicationId,
        contactId: null,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        role: form.role,
        knownFrom: "none",
        email: form.email.trim(),
        emailSource: "paul",
      },
      addWords,
    );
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
              {targetLines(t).map((line) => (
                <p key={line} className="muted">
                  {line}
                </p>
              ))}
              <div className="preview-actions">
                {!t.optedOut ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void post("/api/outreach/opt-out", { targetId: t.id }, optOutWords)
                    }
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
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
