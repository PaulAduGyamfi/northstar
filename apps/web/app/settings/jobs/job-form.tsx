"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
  preferenceItems,
  preferenceProblem,
} from "../../../src/preference-suggestions";
import styles from "../profile-settings.module.css";
import { PreferencePicker } from "./preference-picker";

// The "What jobs you want" form: searchable title/place choices, the ways
// of working, pay and currency, and Save. It goes only through the API's session endpoint, which
// checks each field like `jobs prefs set` and re-scores your jobs; the save shows in the feed.
export function JobForm({ values, onSaved }: { values: JobPreferences; onSaved?: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(initialJobForm(values));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [titleQuery, setTitleQuery] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [search, setSearch] = useState<Worker | null>();
  useEffect(() => {
    // Keep the two short lists and custom entry available even if the larger
    // catalogs can't load. Index them only while this settings page is open.
    try {
      const local = new Worker(new URL("./preference-search.ts", import.meta.url), {
        type: "module",
      });
      local.onerror = () => setSearch(null);
      setSearch(local);
      return () => local.terminate();
    } catch {
      // Some embedded browsers block worker creation synchronously.
      setSearch(null);
    }
  }, []);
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
    if (onSaved && !next.titles.trim()) {
      setFailed(true);
      setLines(["Add at least one job title, or skip this step for now."]);
      return;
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
      if (res.status === 200 && typeof body.saved === "boolean") {
        onSaved?.();
        router.refresh();
      } else if (res.ok) {
        setFailed(true);
        setLines(["Couldn’t confirm your choices. Check your profile before trying again."]);
      }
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
      <fieldset disabled={busy} className={`preference-fields ${styles.preferences}`}>
        <legend className="visually-hidden">Your job preferences</legend>
        <PreferencePicker
          id="jobs-titles"
          label="Job titles you want"
          hint={
            onSaved
              ? "Search or type a title, like Backend Engineer."
              : "Search by title, field or specialty. Try AI Engineer, nursing or HVAC."
          }
          selected={preferenceItems(form.titles)}
          query={titleQuery}
          field="titles"
          search={search}
          onQuery={(value) => {
            setTitleQuery(value);
            setLines([]);
          }}
          onChange={(values) => changed({ ...form, titles: values.join("\n") })}
        />
        {!onSaved && (
          <>
            <label htmlFor="jobs-seniority">Level, like Senior or Lead (one per line)</label>
            <textarea
              id="jobs-seniority"
              className="field"
              rows={2}
              value={form.seniority}
              onChange={setText("seniority")}
            />
          </>
        )}
        <PreferencePicker
          id="jobs-locations"
          label="Places you'd work"
          hint={
            onSaved
              ? "Choose a city, region or country if you have a preference."
              : "Search by city, borough, state or country. Try Dallas, Texas or Bronx, NY. Northstar looks for the full place name you save."
          }
          selected={preferenceItems(form.locations)}
          query={locationQuery}
          field="locations"
          search={search}
          onQuery={(value) => {
            setLocationQuery(value);
            setLines([]);
          }}
          onChange={(values) => changed({ ...form, locations: values.join("\n") })}
        />
        <fieldset className={styles.choices}>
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
        {!onSaved && (
          <>
            <div className={styles.pay}>
              <div>
                <label htmlFor="jobs-floor">Minimum annual pay (optional)</label>
                <input
                  id="jobs-floor"
                  className="field"
                  inputMode="numeric"
                  value={form.compFloor}
                  onChange={setText("compFloor")}
                />
              </div>
              <div>
                <label htmlFor="jobs-target">Target annual pay (optional)</label>
                <input
                  id="jobs-target"
                  className="field"
                  inputMode="numeric"
                  value={form.compTarget}
                  onChange={setText("compTarget")}
                />
              </div>
              <div>
                <label htmlFor="jobs-currency">Currency</label>
                <input
                  id="jobs-currency"
                  className="field"
                  maxLength={3}
                  placeholder="USD or EUR"
                  value={form.currency}
                  onChange={setText("currency")}
                />
              </div>
            </div>
            <label htmlFor="jobs-dealbreakers">Words that rule a job out (one per line)</label>
            <textarea
              id="jobs-dealbreakers"
              className="field"
              rows={2}
              value={form.dealbreakers}
              onChange={setText("dealbreakers")}
            />
          </>
        )}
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
        {busy ? "Saving…" : onSaved ? "Save and continue" : "Save choices"}
      </button>
    </form>
  );
}
