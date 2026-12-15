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

import {
  addPreference,
  LOCATION_SUGGESTIONS,
  preferenceItems,
  preferenceProblem,
  TITLE_SUGGESTIONS,
} from "../../../src/preference-suggestions";
import { PreferencePicker } from "./preference-picker";

// The "What jobs you want" form: searchable title/place choices, the ways
// of working, pay and currency, and Save. It goes only through the API's session endpoint, which
// checks each field like `jobs prefs set` and re-scores your jobs; the save shows in the feed.
export function JobForm({ values }: { values: JobPreferences }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(initialJobForm(values));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [titleQuery, setTitleQuery] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  function changed(next: Form) {
    setForm(next);
    setLines([]);
    setFailed(false);
  }

  const setText =
    (key: Exclude<keyof Form, "remote">) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      changed({ ...form, [key]: e.target.value });
  const toggle = (kind: RemoteKind) => (e: React.ChangeEvent<HTMLInputElement>) =>
    changed({
      ...form,
      remote: e.target.checked ? [...form.remote, kind] : form.remote.filter((k) => k !== kind),
    });

  async function save() {
    // Save includes text still in either input so a click never discards an unadded choice.
    const next = { ...form };
    for (const [field, query] of [
      ["titles", titleQuery],
      ["locations", locationQuery],
    ] as const) {
      if (!query.trim()) continue;
      const selected = preferenceItems(next[field]);
      const problem = preferenceProblem(query, selected);
      if (problem) {
        setFailed(true);
        setLines(["Not saved.", problem]);
        return;
      }
      next[field] = addPreference(selected, query).join("\n");
    }
    setForm(next);
    setTitleQuery("");
    setLocationQuery("");
    setBusy(true);
    setLines([]);
    try {
      const res = await apiFetch("/api/settings/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: jobBody(next),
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
      <fieldset disabled={busy} className="preference-fields">
        <legend className="visually-hidden">Your job preferences</legend>
        <PreferencePicker
          id="jobs-titles"
          label="Job titles you want"
          hint="Find a title from any field, or add your own. For example: Registered Nurse or Project Manager."
          selected={preferenceItems(form.titles)}
          query={titleQuery}
          catalog={TITLE_SUGGESTIONS}
          onQuery={(value) => {
            setTitleQuery(value);
            setLines([]);
          }}
          onChange={(values) => changed({ ...form, titles: values.join("\n") })}
        />
        <label htmlFor="jobs-seniority">Level, like Senior or Lead (one per line)</label>
        <textarea
          id="jobs-seniority"
          className="field"
          rows={2}
          value={form.seniority}
          onChange={setText("seniority")}
        />
        <PreferencePicker
          id="jobs-locations"
          label="Places you'd work"
          hint="Type a city, region or country. Include the region when places share a name. Northstar looks for this full name in job locations."
          selected={preferenceItems(form.locations)}
          query={locationQuery}
          catalog={LOCATION_SUGGESTIONS}
          onQuery={(value) => {
            setLocationQuery(value);
            setLines([]);
          }}
          onChange={(values) => changed({ ...form, locations: values.join("\n") })}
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
        <label htmlFor="jobs-floor">
          Lowest pay you'd take, per year (you can leave this empty)
        </label>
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
        <label htmlFor="jobs-dealbreakers">Words that rule a job out (one per line)</label>
        <textarea
          id="jobs-dealbreakers"
          className="field"
          rows={2}
          value={form.dealbreakers}
          onChange={setText("dealbreakers")}
        />
      </fieldset>
      {busy ? <p role="status">Saving your choices…</p> : null}
      {lines.length > 0 ? (
        <div className={failed ? "error" : "muted"} role={failed ? "alert" : "status"}>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save choices"}
      </button>
    </form>
  );
}
