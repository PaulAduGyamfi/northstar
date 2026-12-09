"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  type AlertField,
  type AlertSettings,
  changeBody,
  quietValue,
  saveWords,
  zoneChoices,
} from "../../../src/search-settings";

// One alert setting's form (NS-199 slice 3): its input, Save and "Go back to the starting
// setting". It goes only through the API's session endpoint, which checks the value like
// `jobs alerts set`; the change shows in the feed.
export function AlertSettingForm({
  field,
  settings,
}: {
  field: AlertField;
  settings: AlertSettings;
}) {
  const router = useRouter();
  const range = settings.quiet === "off" ? null : settings.quiet.split("-");
  const [off, setOff] = useState(settings.quiet === "off");
  const [start, setStart] = useState(range?.[0] ?? "22:00");
  const [end, setEnd] = useState(range?.[1] ?? "07:00");
  const [zone, setZone] = useState(settings.timeZone);
  const [tier1, setTier1] = useState(settings.tier1InQuietHours);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // After a save the page refreshes with the stored settings: show them in the inputs too (the
  // starting setting after "Go back", say), while the message from the save stays.
  useEffect(() => {
    const r = settings.quiet === "off" ? null : settings.quiet.split("-");
    setOff(settings.quiet === "off");
    setStart(r?.[0] ?? "22:00");
    setEnd(r?.[1] ?? "07:00");
    setZone(settings.timeZone);
    setTier1(settings.tier1InQuietHours);
  }, [settings.quiet, settings.timeZone, settings.tier1InQuietHours]);

  // The value this form would send, or null when it can't be sent yet.
  const value =
    field === "quiet"
      ? quietValue(off, start, end)
      : field === "zone"
        ? zone.trim() || null
        : String(tier1);

  async function send(body: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/alerts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const saved = res.ok ? ((await res.json()) as { saved?: unknown }).saved === true : null;
      setMessage(saveWords(res.status, saved));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar. Not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value !== null) void send(changeBody(field, value));
      }}
    >
      {field === "quiet" ? (
        <fieldset>
          <legend>Quiet hours</legend>
          <label>
            <input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} /> No
            quiet hours
          </label>{" "}
          <label>
            From{" "}
            <input
              type="time"
              value={start}
              disabled={off}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>{" "}
          <label>
            to{" "}
            <input
              type="time"
              value={end}
              disabled={off}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </fieldset>
      ) : field === "zone" ? (
        <label>
          The place whose time you live by{" "}
          <select value={zone} onChange={(e) => setZone(e.target.value)}>
            {zoneChoices(settings.timeZone).map((c) => (
              <option key={c.zone} value={c.zone}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          <input type="checkbox" checked={tier1} onChange={(e) => setTier1(e.target.checked)} />{" "}
          Still tell me about jobs at the companies I care most about (the ones checked every 10
          minutes) during quiet hours
        </label>
      )}{" "}
      <button type="submit" className="secondary" disabled={busy || value === null}>
        Save
      </button>{" "}
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void send(changeBody(field, null))}
      >
        Go back to the starting setting
      </button>
      {/* One message area that stays mounted; the page keys this form by field, so a refresh
          after Save keeps its answer. */}
      <p role="status">{message}</p>
    </form>
  );
}
