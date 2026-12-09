"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  type PlanSettings,
  SETTING_FIELDS,
  settingsBody,
  settingsForm,
  settingsSaveWords,
} from "../../../src/grow-tracks";
import { REACH_FAILED } from "../../../src/plain-words";

// "How much time you have" (NS-324 slice 1, GRW-004): the planner's settings, checked by the
// API with the same rule as `profile growth settings set`.
export function SettingsForm({ settings }: { settings: PlanSettings }) {
  const router = useRouter();
  const [form, setForm] = useState(() => settingsForm(settings));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    const checked = settingsBody(form);
    if (!checked.ok) {
      setMessage(checked.problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/growth/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: checked.body,
      });
      setMessage(settingsSaveWords(res.status));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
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
      {SETTING_FIELDS.map((f) => (
        <div key={f.key}>
          <label htmlFor={`plan-${f.key}`}>{f.label}</label>
          <input
            id={`plan-${f.key}`}
            className="field"
            type="number"
            min={f.min}
            max={f.max}
            step={f.key === "weeklyMinutes" ? "any" : 1}
            value={form[f.key]}
            onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
          />
        </div>
      ))}
      <button type="submit" className="secondary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </form>
  );
}
