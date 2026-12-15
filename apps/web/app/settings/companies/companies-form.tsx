"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  addWords,
  changeWords,
  DISCOVERY_SWITCH,
  discoveryButton,
  discoveryReason,
  discoveryWords,
  foundLine,
  TIER_CHOICES,
  type Tier,
  type WatchRow,
  watchLines,
  watchName,
} from "../../../src/company-watch";
import styles from "../profile-settings.module.css";

const REACH = "Couldn't reach Northstar. Nothing changed.";

// Add a company (NS-298 slice 3): paste its job list's link and choose how often to check. It goes
// only through the API's session endpoint, which checks the link like `jobs watch add`.
export function AddCompany() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [tier, setTier] = useState<Tier>(2);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/companies/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, tier }),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: unknown; error?: unknown };
      setMessage(addWords(res.status, body));
      if (res.ok) {
        setUrl("");
        router.refresh();
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <label htmlFor="company-url">Link to the company's job list</label>
      <input
        id="company-url"
        className="field"
        type="url"
        inputMode="url"
        placeholder="https://jobs.lever.co/acme"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <fieldset>
        <legend>How often to check</legend>
        {TIER_CHOICES.map((c) => (
          <label key={c.value}>
            <input
              type="radio"
              name="company-tier"
              value={c.value}
              checked={tier === c.value}
              onChange={() => setTier(c.value)}
            />{" "}
            {c.label}
          </label>
        ))}
      </fieldset>
      <button type="submit" className="primary" disabled={busy || url.trim() === ""}>
        Add
      </button>
      <p role="status">{message}</p>
    </form>
  );
}

// The companies watched now, each with its status in words, Remove, and Try again once it stopped.
export function WatchList({ watches }: { watches: WatchRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function change(w: WatchRow, action: "remove" | "retry") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/settings/companies/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: w.id }),
      });
      setMessage(changeWords(action, res.status));
      if (res.ok || res.status === 404) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH);
    } finally {
      setBusy(false);
    }
  }

  // One message area that stays mounted, so "Stopped watching it." still shows after the last
  // company is removed and the list empties.
  return (
    <>
      {watches.length === 0 ? (
        <p className="muted">No companies yet. Paste a link above to add the first one.</p>
      ) : (
        <WatchItems watches={watches} busy={busy} change={change} />
      )}
      <p role="status">{message}</p>
    </>
  );
}

function WatchItems({
  watches,
  busy,
  change,
}: {
  watches: WatchRow[];
  busy: boolean;
  change: (w: WatchRow, action: "remove" | "retry") => Promise<void>;
}) {
  return (
    <>
      <h2>Watching</h2>
      <ul className="status-list">
        {watches.map((w) => {
          const lines = watchLines(w);
          const found = foundLine(w);
          const name = watchName(w);
          return (
            <li key={w.id}>
              <div className={styles.rowDetails}>
                <strong>{name}</strong>
                <span className="status-label" data-on={w.status === "ok" ? "true" : "false"}>
                  {lines.status}
                </span>
                <span className="muted">{lines.detail}</span>
                {found ? <span className="muted">{found}</span> : null}
              </div>
              <span>
                {w.status === "quarantined" ? (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      aria-label={`Try again: ${name}`}
                      onClick={() => void change(w, "retry")}
                    >
                      Try again
                    </button>{" "}
                  </>
                ) : null}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  aria-label={`Remove: ${name}`}
                  onClick={() => void change(w, "remove")}
                >
                  Remove
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// "Stop finding new companies" / "Start finding new companies" (NS-330 slice 4): flips the
// `source:discovery` switch through the Status page's own endpoint, as Paul, with a fixed reason.
// Paused, Northstar adds no new company by itself; the ones it added keep being checked.
export function DiscoveryToggle({ on }: { on: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function flip() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/system/kill-switches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subsystem: DISCOVERY_SWITCH,
          enabled: !on,
          reason: discoveryReason(on),
        }),
      });
      if (!res.ok) {
        setMessage(discoveryWords(res.status));
        return;
      }
      router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" disabled={busy} onClick={() => void flip()}>
        {discoveryButton(on)}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
