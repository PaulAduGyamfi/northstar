"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  countChoices,
  type Feature,
  type FeatureKey,
  featureBody,
  featureSaveWords,
  shareChoices,
  switchButtonWords,
} from "../../../src/feature-settings";

// One feature's controls (NS-319): a switch's one big button, or the day limit's picker, and
// "Go back to the starting setting" when Paul chose a value. It goes only through the server's
// session route, which checks the value; the change shows in the feed.
export function FeatureForm({
  feature,
  title,
}: {
  feature: Feature & { key: FeatureKey };
  title: string;
}) {
  const router = useRouter();
  // The picker's number: a count as it is, a share in hundredths (0.92 is 92); a share not set yet
  // is 0, "Pick one", so one careless Save can't choose the lowest number.
  const stored =
    feature.kind === "count"
      ? feature.value
      : feature.kind === "share"
        ? feature.value === null
          ? 0
          : Math.round(feature.value * 100)
        : 0;
  const [count, setCount] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // After a save the page refreshes with the value in effect (the starting one after "Go back"):
  // show it in the picker too, while the message stays.
  useEffect(() => setCount(stored), [stored]);

  async function send(value: boolean | number | null) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/features", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: featureBody(feature.key, value),
      });
      const saved = res.ok ? ((await res.json()) as { saved?: unknown }).saved === true : null;
      setMessage(
        featureSaveWords(res.status, saved, {
          key: feature.key,
          ...(typeof value === "boolean" ? { on: value } : {}),
        }),
      );
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(
        isTimeout(error)
          ? TIMED_OUT_MESSAGE
          : "That did not save because Northstar is not answering. Check that it is running, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="feature-actions">
      {feature.kind === "switch" ? (
        <button
          type="button"
          className="secondary"
          aria-pressed={feature.on}
          aria-label={`${switchButtonWords(feature.on)}: ${title}`}
          disabled={busy}
          onClick={() => void send(!feature.on)}
        >
          {switchButtonWords(feature.on)}
        </button>
      ) : feature.kind === "share" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(count / 100);
          }}
        >
          <label>
            How alike, out of 100{" "}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {count === 0 ? (
                <option value={0} disabled>
                  Pick one
                </option>
              ) : null}
              {shareChoices(feature.min, feature.max).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>{" "}
          <button
            type="submit"
            className="secondary"
            disabled={
              busy ||
              count === 0 ||
              (feature.value !== null && count === Math.round(feature.value * 100))
            }
          >
            Save
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(count);
          }}
        >
          <label>
            How many a day{" "}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {countChoices(feature.min, feature.max).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>{" "}
          {/* Secondary: turning Northstar on stays the page's one main button (#574). */}
          <button type="submit" className="secondary" disabled={busy || count === feature.value}>
            Save
          </button>
        </form>
      )}
      {feature.setByYou ? (
        <button type="button" className="secondary" disabled={busy} onClick={() => void send(null)}>
          Go back to the starting setting
        </button>
      ) : null}
      {/* One message area that stays mounted, so the refresh after a save keeps it on screen. */}
      <p role="status">{message}</p>
    </div>
  );
}
