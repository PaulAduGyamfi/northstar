"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  type JobForm as Form,
  initialJobForm,
  type JobPreferences,
  jobBody,
  jobSaveWords,
  REMOTE_CHOICES,
  type RemoteKind,
} from "../../../src/job-settings";

// The "What jobs you want" form (NS-298 slice 2): one box per list (one item per line), the ways
// of working, pay and currency, and Save. It goes only through the API's session endpoint, which
// checks each field like `jobs prefs set` and re-scores your jobs; the save shows in the feed.
export function JobForm({ values }: { values: JobPreferences }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(initialJobForm(values));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  const setText =
    (key: Exclude<keyof Form, "remote">) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [key]: e.target.value });
  const toggle = (kind: RemoteKind) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({
      ...form,
      remote: e.target.checked ? [...form.remote, kind] : form.remote.filter((k) => k !== kind),
    });

  async function save() {
    setBusy(true);
    setLines([]);
    try {
      const res = await apiFetch("/api/settings/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: jobBody(form),
      });
      const body = (await res.json().catch(() => ({}))) as {
        saved?: unknown;
        rescored?: unknown;
        error?: unknown;
      };
      setFailed(!res.ok);
      setLines(jobSaveWords(res.status, body));
      if (res.ok) router.refresh();
    } catch (error) {
      setFailed(true);
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar. Not saved."]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor="jobs-titles">Job titles you want (one per line)</label>
      <textarea
        id="jobs-titles"
        className="field"
        rows={3}
        value={form.titles}
        onChange={setText("titles")}
      />
      <label htmlFor="jobs-seniority">Level, like Senior or Lead (one per line)</label>
      <textarea
        id="jobs-seniority"
        className="field"
        rows={2}
        value={form.seniority}
        onChange={setText("seniority")}
      />
      <label htmlFor="jobs-locations">Places you'd work, like a city (one per line)</label>
      <textarea
        id="jobs-locations"
        className="field"
        rows={2}
        value={form.locations}
        onChange={setText("locations")}
      />
      <fieldset>
        <legend>Ways of working you'd take</legend>
        {REMOTE_CHOICES.map((c) => (
          <label key={c.value}>
            <input
              type="checkbox"
              checked={form.remote.includes(c.value)}
              onChange={toggle(c.value)}
            />{" "}
            {c.label}
          </label>
        ))}
      </fieldset>
      <label htmlFor="jobs-floor">Lowest pay you'd take, per year (you can leave this empty)</label>
      <input
        id="jobs-floor"
        className="field"
        inputMode="numeric"
        value={form.compFloor}
        onChange={setText("compFloor")}
      />
      <label htmlFor="jobs-target">
        Pay you're aiming for, per year (you can leave this empty)
      </label>
      <input
        id="jobs-target"
        className="field"
        inputMode="numeric"
        value={form.compTarget}
        onChange={setText("compTarget")}
      />
      <label htmlFor="jobs-currency">Currency, like USD or EUR</label>
      <input
        id="jobs-currency"
        className="field"
        maxLength={3}
        value={form.currency}
        onChange={setText("currency")}
      />
      <label htmlFor="jobs-dealbreakers">
        Deal-breakers: words that rule a job out (one per line)
      </label>
      <textarea
        id="jobs-dealbreakers"
        className="field"
        rows={2}
        value={form.dealbreakers}
        onChange={setText("dealbreakers")}
      />
      {lines.length > 0 ? (
        <div className={failed ? "error" : "muted"} role={failed ? "alert" : "status"}>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      <button type="submit" className="primary" disabled={busy}>
        Save
      </button>
    </form>
  );
}
