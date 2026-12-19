"use client";

import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import {
  FORGET_LABEL,
  FORGET_SURE,
  forgotWords,
  howKnown,
  KEEP_LABEL,
  type Person,
  personInitials,
  personName,
  personRole,
  YES_FORGET,
} from "../src/network";
import { REACH_FAILED } from "../src/plain-words";
import { ListRow, RowList } from "../src/ui";

// People Paul knows (NS-531), each with Forget: it asks once more, then deletes that one person
// through POST /network/forget. Names, titles and companies are shown as text only.
export function PeopleRows({ people, label }: { people: Person[]; label: string }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const shown = people.filter((p) => !gone.has(p.id));
  return (
    <>
      <RowList label={label}>
        {shown.map((p) => (
          <li key={p.id}>
            <ListRow
              lead={
                <span className="monogram monogram-letter size-10 text-row" aria-hidden="true">
                  {personInitials(p)}
                </span>
              }
              title={personName(p)}
              subtitle={[personRole(p), howKnown(p)].filter(Boolean).join(" · ")}
              trailing={
                <ForgetPerson
                  person={p}
                  onDone={(words, forgot) => {
                    setMessage(words);
                    if (forgot) setGone((g) => new Set(g).add(p.id));
                  }}
                />
              }
            />
          </li>
        ))}
      </RowList>
      <p className="muted" aria-live="polite">
        {message}
      </p>
    </>
  );
}

function ForgetPerson({
  person,
  onDone,
}: {
  person: Person;
  onDone: (words: string, forgot: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = personName(person);

  async function forget() {
    setBusy(true);
    try {
      const res = await apiFetch("/api/network/forget", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "one", id: person.id }),
      });
      const json = (await res.json().catch(() => null)) as { forgotten?: unknown } | null;
      const forgotten = res.ok && typeof json?.forgotten === "number" ? json.forgotten : null;
      // Already gone (0) reads as done too: the row should go either way.
      onDone(forgotWords(forgotten), forgotten !== null);
    } catch (error) {
      onDone(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED, false);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} aria-label={`${FORGET_LABEL} ${name}`}>
        {FORGET_LABEL}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <span>{FORGET_SURE}</span>
      <button type="button" disabled={busy} onClick={forget} aria-label={`${YES_FORGET} ${name}`}>
        {YES_FORGET}
      </button>
      <button type="button" disabled={busy} onClick={() => setAsking(false)}>
        {KEEP_LABEL}
      </button>
    </span>
  );
}
