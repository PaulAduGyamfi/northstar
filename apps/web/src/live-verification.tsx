"use client";

import { CircleCheck, Clock3, Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { livePuzzle, type PendingPick, type Point } from "./live-puzzle";
import { type ApplicationView, TimelineBody } from "./pipeline";

type Site = "Ashby" | "Lever";
type Pending = {
  id: string;
  applicationId: string;
  kind: "captcha" | "code";
  expiresAt: number;
  site?: Site;
};
type View = { ticket: string; digits?: number };
const path = "/api/verification";
type VerificationResult =
  | "checking"
  | "sent"
  | "unconfirmed"
  | "delayed"
  | "unavailable"
  | "invalid"
  | "challenge"
  | "withdrawn";

function outcomeOf(app: ApplicationView): VerificationResult {
  if (app.status === "submitted" || app.status === "confirmed") return "sent";
  if (app.status === "withdrawn") return "withdrawn";
  if (app.status !== "needs_human") return "checking";
  if (app.stop?.reason === "captcha" || app.stop?.reason === "mfa") return "challenge";
  if (
    app.stop?.reason === "no_confirmation" &&
    app.stop.steps?.some((s) => s.step === "submit" && s.outcome === "validation_failed")
  )
    return "invalid";
  return "unconfirmed";
}

// Closing a challenge says nothing about submission. Allow the browser's 30-second
// receipt wait plus time to persist the result. A read timeout is never a rejection.
export function watchVerification(
  applicationId: string,
  report: (result: VerificationResult) => void,
) {
  const controller = new AbortController();
  const until = Date.now() + 60_000;
  let timer: ReturnType<typeof setTimeout>;
  async function check() {
    let app: ApplicationView | undefined;
    try {
      const response = await fetch(
        `/api/applications/timeline?id=${encodeURIComponent(applicationId)}`,
        {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
        },
      );
      const timeline = response.ok ? TimelineBody.safeParse(await response.json()) : null;
      if (timeline?.success && timeline.data.application.applicationId === applicationId)
        app = timeline.data.application;
    } catch {
      // A transient read failure can recover on the next poll.
    }
    if (controller.signal.aborted) return;
    const result = app && outcomeOf(app);
    if (result && result !== "checking") report(result);
    else if (Date.now() >= until) report(app ? "delayed" : "unavailable");
    else timer = setTimeout(check, 1500);
  }
  void check();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export function verificationEnding(
  result: VerificationResult,
  expired: boolean,
  codeEntered: boolean,
  site: Site = "Ashby",
) {
  if (result === "sent") {
    return {
      title: "Application sent",
      detail: "Northstar recorded this application as sent.",
      tone: "success",
    } as const;
  }
  if (result === "delayed" || result === "unavailable") {
    return {
      title: result === "delayed" ? "Still waiting for a result" : "Couldn’t read the application",
      detail:
        "Open the application for the latest status. Don’t submit again while the result is unclear.",
      tone: "neutral",
    } as const;
  }
  if (result === "withdrawn") {
    return {
      title: "Application closed",
      detail: "Open the application to see its history.",
      tone: "neutral",
    } as const;
  }
  if (result === "invalid" || result === "challenge") {
    return {
      title: result === "invalid" ? `${site} flagged an answer` : `${site} still showed a check`,
      detail:
        "Northstar didn’t see a receipt. Check the application and your email before sending again.",
      tone: "neutral",
    } as const;
  }
  if (expired && result === "checking") {
    return {
      title: "Time ran out",
      detail: "The time to verify ended. Northstar is still checking for a receipt.",
      tone: "timeout",
    } as const;
  }
  if (result === "checking") {
    return {
      title: codeEntered ? "Code entered" : "Checking your submission",
      detail: `Northstar is waiting for ${site} to confirm that it received your application.`,
      tone: "neutral",
    } as const;
  }
  return {
    title: "Submission unconfirmed",
    detail:
      "Northstar couldn’t confirm receipt. Check the application and your email before sending again.",
    tone: "neutral",
  } as const;
}
export function remainingTime(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Timer({ expiresAt }: { expiresAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <strong role="timer" className="verification-clock" data-urgent={expiresAt - now <= 30000}>
      {remainingTime(expiresAt - now)} left
    </strong>
  );
}

export function LiveVerification() {
  const [items, setItems] = useState<Pending[]>([]);
  const [opened, setOpened] = useState<Pending | null>(null);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (response.status === 401) {
          if (!stopped) {
            setItems([]);
            setOpened(null);
          }
          return;
        }
        if (response.ok) {
          const { pending } = (await response.json()) as { pending: Pending[] };
          if (!stopped) {
            setItems(pending);
            // A second step on the same application shares its original deadline.
            if (opened && !pending.some((item) => item.id === opened.id)) {
              const next = pending.find(
                (item) =>
                  item.applicationId === opened.applicationId &&
                  item.expiresAt === opened.expiresAt,
              );
              if (next) setOpened(next);
            }
          }
        }
      } catch {
        /* A transient disconnect does not discard a code being typed. */
      }
      if (!stopped) timer = setTimeout(poll, opened ? 1200 : 4000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [opened]);
  if (!opened && !items.length) return null;
  return (
    <>
      <aside className="verification-alert" aria-label="Application verification">
        {items.map((item) => (
          <div key={item.id}>
            <span role="alert">
              {item.site ?? "Ashby"} needs {item.kind === "captcha" ? "a CAPTCHA" : "an email code"}
            </span>
            <Timer expiresAt={item.expiresAt} />
            <button type="button" className="primary" onClick={() => setOpened(item)}>
              Verify
            </button>
          </div>
        ))}
      </aside>
      {opened && (
        <Panel
          key={opened.id}
          item={opened}
          live={items.some((i) => i.id === opened.id)}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
}

async function postVerification(id: string, data: object) {
  const response = await fetch(path, {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(5500),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, ...data }),
  });
  if (!response.ok) throw Error();
  return response.json();
}

function Panel({ item, live, close }: { item: Pending; live: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [expired, setExpired] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [done, setDone] = useState(false);
  const [result, setResult] = useState<VerificationResult>("checking");
  const working = useRef(false);
  const code = item.kind === "code";
  const site = item.site ?? "Ashby";
  const active = live && !expired && !done;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!live || done) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, item.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [done, item.expiresAt, live]);

  useEffect(() => {
    if (active) return;
    setResult("checking");
    return watchVerification(item.applicationId, setResult);
  }, [active, item.applicationId]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const puzzle = useRef<ReturnType<typeof livePuzzle> | null>(null);
  const [picks, setPicks] = useState<PendingPick[]>([]);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active || code || !canvas.current) return;
    const session = livePuzzle({
      canvas: canvas.current,
      expiresAt: item.expiresAt,
      send: (data) => postVerification(item.id, data),
      status: setMessage,
      pendingPicks: setPicks,
      display: () => setVisible(true),
    });
    puzzle.current = session;
    return () => {
      session.close();
      puzzle.current = null;
    };
  }, [active, code, item.id, item.expiresAt]);
  function select(point: Point) {
    puzzle.current?.tap(point);
  }
  async function update(value?: string) {
    if (working.current || !active || !code || Date.now() >= item.expiresAt) return;
    working.current = true;
    setBusy(true);
    try {
      if (value && view) {
        const result = await postVerification(item.id, {
          action: "code",
          ticket: view.ticket,
          code: value,
        });
        if (result.entered) {
          setDone(true);
          return;
        }
        setMessage("Check the code and try again.");
      }
      setView(await postVerification(item.id, { action: "view" }));
    } catch {
      setView(null);
      setMessage("Waiting for the site. Check the application before trying again.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const loadCode = useEffectEvent(() => void update());
  useEffect(() => {
    if (active && code) loadCode();
  }, [active, code]);

  const ending = verificationEnding(result, expired, done, site);
  const EndingIcon =
    ending.tone === "success" ? CircleCheck : ending.tone === "timeout" ? Clock3 : Info;
  return (
    <dialog
      ref={dialog}
      className="verification-panel"
      aria-labelledby="verify-title"
      onClose={close}
    >
      {active ? (
        <>
          <div className="verification-head">
            <h2 id="verify-title">{code ? "Verify your email" : "Complete the CAPTCHA"}</h2>
            <Timer expiresAt={item.expiresAt} />
          </div>
          <p>
            {site} ·{" "}
            <Link href={`/pipeline/${item.applicationId}`} target="_blank" rel="noopener">
              View application
            </Link>
          </p>
          <p>
            Northstar will wait for the time shown. {site} may expire{" "}
            {code ? "the code" : "the puzzle"} sooner.
          </p>
          {code ? (
            view && (
              <CodeEntry digits={view.digits} busy={busy} enter={(value) => void update(value)} />
            )
          ) : (
            <button
              type="button"
              className="verification-puzzle"
              aria-label="Live CAPTCHA. Use arrow keys to position the cursor and Enter to click."
              hidden={!visible}
              onKeyDown={(event) => {
                const step = event.shiftKey ? 0.01 : 0.05;
                const dx =
                  event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
                const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
                if (dx || dy) {
                  event.preventDefault();
                  const clamp = (v: number) => Math.min(0.99, Math.max(0.01, v));
                  setCursor({
                    x: clamp((cursor?.x ?? 0.5) + dx),
                    y: clamp((cursor?.y ?? 0.5) + dy),
                  });
                }
              }}
              onClick={(event) => {
                if (!event.detail) {
                  if (cursor) select(cursor);
                  else setCursor({ x: 0.5, y: 0.5 });
                  return;
                }
                const rect = canvas.current?.getBoundingClientRect();
                if (!rect?.width || !rect.height) return;
                setCursor(null);
                select({
                  x: (event.clientX - rect.left) / rect.width,
                  y: (event.clientY - rect.top) / rect.height,
                });
              }}
            >
              <canvas ref={canvas} aria-label={`${site} verification challenge`} />
              {picks.map((pick) => (
                <span
                  key={pick.id}
                  className="verification-pending"
                  aria-hidden="true"
                  style={{ left: `${pick.x * 100}%`, top: `${pick.y * 100}%` }}
                />
              ))}
              {cursor && <span style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }} />}
            </button>
          )}
          <p className="verification-status" role="status">
            {busy ? "Updating…" : message || (!code && !visible ? "Loading puzzle…" : "")}
          </p>
          {(!view || !code) && (
            <button
              type="button"
              onClick={() => {
                setMessage("");
                if (code) void update();
                else void puzzle.current?.refresh();
              }}
              disabled={busy}
            >
              Refresh
            </button>
          )}
        </>
      ) : (
        <>
          <div className="verification-ending" data-tone={ending.tone} role="status">
            <EndingIcon aria-hidden="true" size={28} />
            <h2 id="verify-title">{ending.title}</h2>
            <p className="verification-ending-detail">{ending.detail}</p>
          </div>
          <Link className="primary" href={`/pipeline/${item.applicationId}`} onClick={close}>
            View application
          </Link>
        </>
      )}
      <button type="button" onClick={close}>
        Close
      </button>
    </dialog>
  );
}

const slots = [1, 2, 3, 4, 5, 6, 7, 8];
function CodeEntry({
  digits,
  busy,
  enter,
}: {
  digits: number | undefined;
  busy: boolean;
  enter: (value: string) => void;
}) {
  const [length, setLength] = useState(digits ?? 6);
  const [values, setValues] = useState<string[]>([]);
  const row = useRef<HTMLFieldSetElement>(null);
  const focus = (i: number) => row.current?.querySelectorAll("input")[i]?.select();
  useEffect(() => {
    row.current?.querySelector("input")?.focus();
  }, []);
  const complete = slots.slice(0, length).every((n) => values[n - 1]);
  function edit(index: number, value: string) {
    const next = values.slice();
    next[index] = value;
    setValues(next);
  }
  function paste(value: string) {
    const text = value.replace(/[\s-]/g, "");
    if (!/^\d{4,8}$/.test(text) || (digits && digits !== text.length)) return;
    setLength(text.length);
    setValues([...text]);
    requestAnimationFrame(() => focus(text.length - 1));
  }
  return (
    <form
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!complete || busy) return;
        enter(values.join(""));
        setValues([]);
      }}
    >
      <p id="email-code-label">Enter only the email code for this application.</p>
      <fieldset ref={row} className="verification-digits" aria-labelledby="email-code-label">
        {slots.slice(0, length).map((n, i) => (
          <input
            key={n}
            aria-label={`Digit ${n} of ${length}`}
            inputMode="numeric"
            type="text"
            autoComplete={i === 0 ? "one-time-code" : "off"}
            disabled={busy}
            value={values[i] ?? ""}
            onFocus={(e) => e.currentTarget.select()}
            onClick={(e) => e.currentTarget.select()}
            onPaste={(event) => {
              event.preventDefault();
              paste(event.clipboardData.getData("text"));
            }}
            onChange={(event) => {
              const v = event.currentTarget.value;
              if (v.length > 1) {
                paste(v);
                return;
              }
              if (!/^\d?$/.test(v)) return;
              edit(i, v);
              if (v) focus(i + 1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Backspace" && !values[i] && i > 0) {
                event.preventDefault();
                edit(i - 1, "");
                focus(i - 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                focus(i + (event.key === "ArrowLeft" ? -1 : 1));
              }
            }}
          />
        ))}
      </fieldset>
      <button type="submit" className="primary" disabled={busy || !complete}>
        Verify email
      </button>
      {!digits && (
        <label>
          Digits{" "}
          <select
            value={length}
            disabled={busy}
            onChange={(e) => {
              setLength(Number(e.target.value));
              setValues([]);
              focus(0);
            }}
          >
            {slots.slice(3).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}
    </form>
  );
}
