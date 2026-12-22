"use client";

import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../src/client-fetch";
import {
  ARM_WORDS,
  ArmBody,
  ArmState,
  type ArmStateView,
  armMessage,
  FILL_OPEN_READY,
  isOff,
  PAUSE_HREF,
  usedTime,
} from "../src/fill-arm";
import { countdown, GrantBody, grantMessage, prefillCode, secondsLeft } from "../src/handoffs";
import { REACH_FAILED } from "../src/plain-words";

// "Pre-fill" on a "Finish it yourself" card (NS-192 slice 4, ADR-0030): asks the API for a one-time
// grant and shows it as a code for Paul to paste into the extension on the application's tab, with
// a Copy button and a countdown. The code lives in this component's state only (never storage, a
// cookie or the URL) and is cleared when the grant expires.
export function PrefillCode({ handoffId }: { handoffId: string }) {
  return (
    <ArmFill target={{ handoffId }}>
      <OneTimeCode id={handoffId} grantPath="/api/handoffs/prefill-grant" field="handoffId" />
    </ArmFill>
  );
}

// The same code for a job Paul applies to himself (NS-402, ADR-0048): a by-hand grant for one
// application, pasted into the extension on the job site's tab. Its own grant kind: the API never
// takes it for a handoff's, nor a handoff's for it.
export function ByHandCode({ applicationId }: { applicationId: string }) {
  return (
    <ArmFill target={{ applicationId }}>
      <OneTimeCode
        id={applicationId}
        grantPath="/api/applications/by-hand-grant"
        field="applicationId"
        button="Get a code"
      />
    </ArmFill>
  );
}

// "Fill it and open the site" (NS-602): one press arms this handoff's application for the
// extension (ADR-0080: only from a click, never on load) and, once the server says it is armed,
// opens the job's page in a new tab. A refusal opens nothing and says why; "Open the site" stays
// under the card's other options. It never fills, submits or touches a check: the extension's own
// "Fill this application" fills, and only Paul answers a check.
export function FillAndOpen({
  handoffId,
  href,
  label,
  ariaLabel,
  className,
}: {
  handoffId: string;
  href: string;
  label: string;
  ariaLabel: string;
  className: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [off, setOff] = useState(false);

  async function fillAndOpen() {
    setBusy(true);
    setNote(null);
    setOff(false);
    try {
      const res = await apiFetch("/api/applications/fill-arm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoffId }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok || !ArmBody.safeParse(body).success) {
        const error =
          !res.ok && body !== null && typeof body === "object" && "error" in body
            ? String(body.error)
            : null;
        setOff(isOff(error));
        setNote(armMessage(res.status, error));
        return;
      }
      // Armed: open the job's page, an https link the card already checked (safeHref).
      window.open(href, "_blank", "noopener,noreferrer");
      setNote(FILL_OPEN_READY);
    } catch (error) {
      setNote(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="prefill">
      <button
        type="button"
        className={className}
        aria-label={ariaLabel}
        aria-busy={busy}
        disabled={busy}
        onClick={() => void fillAndOpen()}
      >
        {label}
      </button>
      {note ? (
        <span className="muted" role="status">
          {" "}
          {note}
        </span>
      ) : null}
      {off ? (
        <>
          {" "}
          <a href={PAUSE_HREF}>{ARM_WORDS.pauseLink}</a>
        </>
      ) : null}
    </span>
  );
}

// "Fill with the extension" (NS-522, ADR-0080 option 1): Paul's click arms this one application
// for 10 minutes, and the extension's "Fill this application" fills it on the job's page. The arm
// lives on the server; this only shows its state, read again every few seconds while it waits.
// The one-time code stays underneath as the fallback.
function ArmFill({
  target,
  children,
}: {
  target: { handoffId: string } | { applicationId: string };
  children: React.ReactNode;
}) {
  const known = "applicationId" in target ? target.applicationId : null;
  const [applicationId, setApplicationId] = useState<string | null>(known);
  const [state, setState] = useState<ArmStateView | null>(null);
  // The browser's clock, ticked while armed; the seconds left come from the server's end time.
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [off, setOff] = useState(false);

  // Whether the arm is live, so the page asks the server again only while it waits.
  const waiting = state?.state === "armed";

  // The state as the server has it: once on load (when the application is known), then every 5 s
  // only while armed, to see when the extension used it or it ran out.
  useEffect(() => {
    if (applicationId === null) return;
    let stopped = false;
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await apiFetch(`/api/applications/fill-arm?applicationId=${applicationId}`);
        const parsed = ArmState.safeParse(await res.json().catch(() => null));
        if (!stopped && res.ok && parsed.success) setState(parsed.data);
      } catch {
        // A failed read keeps what the page showed; the next one tries again.
      }
    };
    if (!waiting) {
      void read();
      return () => {
        stopped = true;
      };
    }
    const timer = setInterval(() => void read(), 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [applicationId, waiting]);

  // The countdown's clock, ticking only while armed.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  async function arm() {
    setBusy(true);
    setNote(null);
    setOff(false);
    try {
      const res = await apiFetch("/api/applications/fill-arm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(target),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const error =
          body !== null && typeof body === "object" && "error" in body ? String(body.error) : null;
        setOff(isOff(error));
        // A refusal replaces whatever the button said before, so it is never hidden.
        setState(null);
        setNote(armMessage(res.status, error));
        return;
      }
      const parsed = ArmBody.safeParse(body);
      if (!parsed.success) {
        setNote(armMessage(res.status, null));
        return;
      }
      setApplicationId(parsed.data.applicationId);
      setNow(Date.now());
      setState({ state: "armed", at: parsed.data.expiresAt });
    } catch (error) {
      setNote(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  const left = state?.state === "armed" && state.at !== undefined ? secondsLeft(state.at, now) : 0;
  const armed = state?.state === "armed" && left > 0;
  const line = armed
    ? ARM_WORDS.ready(countdown(left))
    : state?.state === "used"
      ? ARM_WORDS.used(usedTime(state.at))
      : state?.state === "expired" || (state?.state === "armed" && left === 0)
        ? ARM_WORDS.expired
        : note;
  return (
    <span className="prefill">
      <button type="button" className="secondary" disabled={busy} onClick={() => void arm()}>
        {ARM_WORDS.button}
      </button>
      {line ? (
        <span className="muted" role="status">
          {" "}
          {line}
        </span>
      ) : null}
      {off || state?.state === "used" ? (
        <>
          {" "}
          <a href={PAUSE_HREF}>{ARM_WORDS.pauseLink}</a>
        </>
      ) : null}
      <details>
        <summary>{ARM_WORDS.codeInstead}</summary>
        {children}
      </details>
    </span>
  );
}

function OneTimeCode({
  id,
  grantPath,
  field,
  button = "Pre-fill",
}: {
  id: string;
  grantPath: string;
  field: "handoffId" | "applicationId";
  button?: string;
}) {
  const [code, setCode] = useState<{ value: string; expiresAt: string } | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Ticks once a second while a code is shown; at zero the code is gone.
  useEffect(() => {
    if (code === null) return;
    const tick = () => {
      const s = secondsLeft(code.expiresAt, Date.now());
      setLeft(s);
      if (s === 0) {
        setCode(null);
        setNote(`That code expired. Press ${button} again for a new one.`);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [code, button]);

  async function ask() {
    setBusy(true);
    setNote(null);
    try {
      const res = await apiFetch(grantPath, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [field]: id }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const error =
          body !== null && typeof body === "object" && "error" in body ? String(body.error) : null;
        setNote(grantMessage(res.status, error));
        return;
      }
      const parsed = GrantBody.safeParse(body);
      const value = parsed.success ? prefillCode(id, parsed.data.grant) : null;
      if (!parsed.success || value === null) {
        setNote(grantMessage(res.status, null));
        return;
      }
      setLeft(secondsLeft(parsed.data.expiresAt, Date.now()));
      setCode({ value, expiresAt: parsed.data.expiresAt });
    } catch (error) {
      setNote(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (code === null) return;
    try {
      await navigator.clipboard.writeText(code.value);
      setNote("Copied. Paste it into the Northstar extension on the application's page.");
    } catch {
      setNote("Couldn't copy. Select the code and copy it yourself.");
    }
  }

  return (
    <span className="prefill">
      {code === null ? (
        <button type="button" className="secondary" disabled={busy} onClick={() => void ask()}>
          {button}
        </button>
      ) : (
        <>
          <input
            readOnly
            aria-label="Fill code"
            value={code.value}
            onFocus={(e) => e.currentTarget.select()}
          />{" "}
          <button type="button" className="secondary" onClick={() => void copy()}>
            Copy
          </button>{" "}
          <span className="muted">Expires in {countdown(left)}</span>
        </>
      )}
      {note ? (
        <span className="muted" role="status">
          {" "}
          {note}
        </span>
      ) : null}
    </span>
  );
}
