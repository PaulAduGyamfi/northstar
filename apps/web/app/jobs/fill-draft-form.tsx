"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  FILL_BUTTON,
  FILL_COMPANY,
  FILL_HEADING,
  FILL_MAX,
  FILL_TITLE,
  fillProblem,
  fillResultWords,
} from "../../src/jobs";

// "Add its title and company" on a saved or sourced draft (NS-338/444). The API fills them through
// the `jobs set` write path, then scores the job; the page reloads to show where it stands.
export function FillDraftForm({
  jobId,
  title,
  company,
}: {
  jobId: string;
  title: string;
  company: string;
}) {
  const router = useRouter();
  const [values, setValues] = useState({ title, company });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = fillProblem(values.title, values.company);
    if (problem !== null) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/jobs/fill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId, title: values.title, company: values.company }),
      });
      const reply: unknown = await res.json().catch(() => null);
      const code = res.ok
        ? (reply as { result?: unknown } | null)?.result
        : (reply as { error?: unknown } | null)?.error;
      setMessage(fillResultWords(res.status, code));
      // A fill, or a job that changed meanwhile, shows its new state on the reloaded row.
      if (res.ok || res.status === 404 || res.status === 409) router.refresh();
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT_MESSAGE : fillResultWords(null, null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="fill-draft" onSubmit={save} aria-label={FILL_HEADING}>
      <p className="muted">{FILL_HEADING}</p>
      <label>
        {FILL_TITLE}
        <input
          value={values.title}
          maxLength={FILL_MAX}
          autoComplete="off"
          onChange={(e) => setValues((v) => ({ ...v, title: e.target.value }))}
        />
      </label>
      <label>
        {FILL_COMPANY}
        <input
          value={values.company}
          maxLength={FILL_MAX}
          autoComplete="off"
          onChange={(e) => setValues((v) => ({ ...v, company: e.target.value }))}
        />
      </label>
      <button type="submit" className="secondary" disabled={busy}>
        {FILL_BUTTON}
      </button>
      {/* One message area that stays mounted, so a screen reader hears each answer. */}
      <div role="status">{message === null ? null : <p>{message}</p>}</div>
    </form>
  );
}
