"use client";

import { Info, Pause, Play, Radar } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../src/client-fetch";
import { CompanyMark } from "../src/company-logo";
import { type Loops, LoopsBody } from "../src/loops";
import {
  ALERTS_HREF,
  type AlertScan,
  ManualStatus,
  type ScanPhase,
  scanUpdate,
} from "../src/manual-scan";
import { watchMotion } from "../src/motion-visibility";
import { scanMessage, scanningState } from "../src/scanning";
import styles from "./scan-status.module.css";

function useScan(initial: Loops | null) {
  const router = useRouter();
  const [loops, setLoops] = useState(initial);
  const [phase, setPhase] = useState<ScanPhase>("idle");
  const [linkedin, setLinkedin] = useState<AlertScan>();
  const request = useRef(0);
  const checking = useRef(false);
  const starting = phase === "starting";

  useEffect(() => {
    const reload = () => router.refresh();
    window.addEventListener("ns:jobs-changed", reload);
    return () => window.removeEventListener("ns:jobs-changed", reload);
  }, [router]);

  useEffect(() => {
    if (starting) return;
    let alive = true;
    let pending = false;
    let timer: number;
    let previous: AlertScan | undefined;
    // While scanning, only the small status endpoint needs faster updates.
    // Schedule after the read finishes so a slow response never stacks requests.
    function schedule() {
      if (!document.hidden) timer = window.setTimeout(refresh, checking.current ? 1000 : 10_000);
    }
    async function refresh() {
      if (document.hidden || pending) return;
      pending = true;
      const version = request.current;
      const current = () => alive && version === request.current;
      try {
        const response = await apiFetch("/api/system/manual-scan", { cache: "no-store" });
        const result = response.ok ? ManualStatus.safeParse(await response.json()) : null;
        if (!current()) return;
        if (result?.success) {
          const next = scanUpdate(checking.current, result.data, previous);
          previous = next.finished ? undefined : next.linkedin;
          // Jobs updates the visible list without reloading the whole page.
          if (next.phase === "running" || next.finished) {
            window.dispatchEvent(
              new CustomEvent("ns:linkedin-progress", {
                detail: next.finished ? null : next.linkedin,
              }),
            );
          }
          if (next.finished) {
            // Refresh the final Jobs page and server counts even if
            // no employer job changed or the board check failed.
            window.dispatchEvent(new Event("ns:jobs-changed"));
            window.dispatchEvent(new Event("ns:changed"));
          }
          checking.current = next.phase === "running";
          setPhase(next.phase);
          setLinkedin(next.linkedin);
        } else if (checking.current) setPhase("unavailable");
      } catch {
        if (current() && checking.current) setPhase("unavailable");
      }
      if (current() && !document.hidden && !checking.current) {
        try {
          const response = await apiFetch("/api/system/loops", { cache: "no-store" });
          const result = response.ok ? LoopsBody.safeParse(await response.json()) : null;
          if (current() && result?.success) setLoops(result.data);
        } catch {
          // Keep the last successful read until the next check.
        }
      }
      pending = false;
      if (current()) schedule();
    }
    function visibility() {
      window.clearTimeout(timer);
      if (!document.hidden) void refresh();
    }
    document.addEventListener("visibilitychange", visibility);
    if (request.current === 0 || checking.current) void refresh();
    else schedule();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [starting]);

  async function start() {
    // A stale GET from before the click must not reset a scan just requested.
    request.current++;
    checking.current = false;
    setLinkedin(undefined);
    setPhase("starting");
    try {
      const response = await apiFetch("/api/system/manual-scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (response.ok) {
        // A single-use scan ID is delivered only to the page that started it.
        // The Chrome bridge also requires a recent trusted button click.
        const started = ManualStatus.safeParse(await response.json());
        if (started.success && started.data.scanId)
          document.dispatchEvent(
            new CustomEvent("ns:resolve-linkedin-background", { detail: started.data.scanId }),
          );
      }
      checking.current = response.ok || response.status === 409;
      setPhase(checking.current ? "running" : "failed");
    } catch {
      setPhase("unavailable");
    }
  }
  return { phase, loops, linkedin, start };
}

// The click also disconnects the extension via its trusted click listener.
// The server can still be checking saved postings without a Chrome connection.
function StopLinkChecks() {
  const [state, setState] = useState<"idle" | "stopping" | "failed">("idle");
  async function stop() {
    setState("stopping");
    try {
      const response = await apiFetch("/api/system/manual-scan/stop-links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      // Keep the button disabled until the status poll confirms the stop.
      if (!response.ok) setState("failed");
    } catch {
      setState("failed");
    }
  }
  return (
    <>
      <button
        type="button"
        className={styles.check}
        data-northstar-stop-links
        disabled={state === "stopping"}
        onClick={stop}
      >
        {state === "stopping" ? "Stopping…" : "Stop checking links"}
      </button>
      {state === "failed" && <p role="alert">Couldn’t confirm the stop. Try again.</p>}
    </>
  );
}

function Sweep({ companies }: { companies: string[] }) {
  return (
    <>
      <span className={styles.grid} />
      <span className={styles.beam} />
      <span className={styles.wave} />
      <span className={styles.wave} />
      {[0, 1, 2, 3].map((slot) => {
        const name = companies[slot];
        return (
          <span key={slot} data-pin={slot} className={name ? styles.pin : styles.blip}>
            {name && <CompanyMark name={name} />}
          </span>
        );
      })}
      {[4, 5, 6, 7, 8, 9].map((slot) => (
        <span key={slot} data-pin={slot} className={styles.blip} />
      ))}
      <span className={styles.halo} />
    </>
  );
}

export function ScanStatus({ initial, companies }: { initial: Loops | null; companies: string[] }) {
  const { phase, loops, linkedin, start } = useScan(initial);
  const [paused, setPaused] = useState(false);
  const [zone, setZone] = useState("UTC");
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const { headline, detail, tone, running, link } = scanMessage(phase, loops, zone, linkedin);
  const schedule = scanningState(loops, zone).detail;
  return (
    <section className={styles.scan} data-tone={tone} data-manual={phase} aria-label="Job scan">
      <div
        key={running ? "sweep" : "still"}
        className={styles.scene}
        ref={running ? watchMotion : undefined}
        aria-hidden="true"
        data-paused={paused}
      >
        {running && <Sweep companies={companies} />}
        <span className={styles.star}>
          <svg
            viewBox="0 0 100 100"
            fill="none"
            stroke="white"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M38 43v7m24-7v7" strokeWidth="7" className={styles.eyes} />
            <path d="M45 54q5 5 10 0" strokeWidth="4" />
          </svg>
        </span>
      </div>
      <div className={styles.message} role="status" aria-atomic="true">
        <strong>
          {headline}
          {running && (
            <span className={styles.dots} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </strong>
        <p>
          {detail}{" "}
          {link ? (
            <Link
              className={running ? "block w-fit mx-auto md:mx-0 mt-1" : "inline-block"}
              href={link.href}
              prefetch={false}
              onNavigate={(event) => {
                if (link.href !== ALERTS_HREF) return;
                // The link targets Recent, even from a direct-only or scored view.
                const heading = document.getElementById("matched-jobs");
                if (!heading || location.pathname !== "/jobs" || location.search) return;
                event.preventDefault();
                heading.focus({ preventScroll: true });
                heading.scrollIntoView({ block: "start" });
              }}
            >
              {link.label}
            </Link>
          ) : null}
        </p>
        {linkedin?.links?.recovery?.state === "running" ||
        (linkedin?.links?.state === "checking" &&
          (linkedin.links.pending || linkedin.links.checked)) ? (
          <StopLinkChecks />
        ) : null}
      </div>
      {running ? (
        <button
          type="button"
          className={styles.pause}
          aria-label={paused ? "Resume animation" : "Pause animation"}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play aria-hidden="true" size={16} /> : <Pause aria-hidden="true" size={16} />}
        </button>
      ) : (
        <button
          type="button"
          data-northstar-check-now=""
          className={styles.check}
          disabled={phase === "starting"}
          title="Check boards, Gmail alerts and LinkedIn job details in the background"
          aria-description="Check due boards and 30 days of Gmail alerts. Look up company links and job details in the background."
          onClick={() => {
            setPaused(false);
            void start();
          }}
        >
          <Radar size={17} aria-hidden="true" />
          Check now
        </button>
      )}
      <Link
        href="/health"
        className={styles.info}
        aria-label="Scan details"
        aria-description={schedule}
        title={schedule}
      >
        <Info size={19} aria-hidden="true" />
      </Link>
    </section>
  );
}
