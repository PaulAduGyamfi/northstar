"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { apiFetch } from "../src/client-fetch";
import { LoadingWire } from "../src/loading-wire";
import { type Loops, LoopsBody } from "../src/loops";
import { scanningState } from "../src/scanning";

const ManualStatus = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
});

export function ScanStatus({ initial }: { initial: Loops | null }) {
  const router = useRouter();
  const lastManual = useRef<z.infer<typeof ManualStatus>["state"]>("idle");
  const [loops, setLoops] = useState(initial);
  const [manual, setManual] = useState<z.infer<typeof ManualStatus>["state"]>("idle");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const [loopResponse, manualResponse] = await Promise.all([
          apiFetch("/api/system/loops", { cache: "no-store" }),
          apiFetch("/api/system/manual-scan", { cache: "no-store" }),
        ]);
        if (!alive) return;
        if (loopResponse.ok) {
          const parsed = LoopsBody.safeParse(await loopResponse.json());
          if (parsed.success) setLoops(parsed.data);
        }
        if (manualResponse.ok) {
          const parsed = ManualStatus.safeParse(await manualResponse.json());
          if (parsed.success) {
            if (lastManual.current === "running" && parsed.data.state === "done") router.refresh();
            lastManual.current = parsed.data.state;
            setManual(parsed.data.state);
            if (parsed.data.state !== "running") setMessage("");
          }
        }
      } catch {
        /* Keep the last known status; the next poll may recover. */
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [router]);
  const state = scanningState(loops);
  const start = async () => {
    lastManual.current = "running";
    setManual("running");
    setMessage("Starting a check of boards that are due now…");
    try {
      const response = await apiFetch("/api/system/manual-scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (response.ok || response.status === 409) {
        setMessage(
          response.ok
            ? "Checking due job boards now. New matches will appear below."
            : "A manual check is already running.",
        );
      } else {
        setManual("failed");
        setMessage("Could not start a scan. Please try again.");
      }
    } catch {
      setManual("failed");
      setMessage("Could not reach Northstar. Please try again.");
    }
  };
  return (
    <div
      className="card scan-status"
      data-tone={state.tone}
      data-manual={manual}
      aria-live="polite"
    >
      {manual === "running" ? (
        <LoadingWire />
      ) : (
        <span className="scan-status-icon" aria-hidden="true">
          <span />
        </span>
      )}
      <div className="scan-status-copy">
        <strong>{manual === "running" ? "Checking job boards now" : state.headline}</strong>
        <p className="muted m-0">{state.detail}</p>
        {message ? <p className="muted m-0">{message}</p> : null}
        {manual === "done" ? (
          <p className="muted m-0">Manual check finished. New matches appear below when found.</p>
        ) : null}
        {manual === "busy" ? (
          <p className="muted m-0">
            A background check was already running. New matches will appear when it finishes.
          </p>
        ) : null}
        {manual === "nothing_due" ? (
          <p className="muted m-0">
            No watched boards were due yet. Northstar will check them on schedule.
          </p>
        ) : null}
        {manual === "failed" ? (
          <p className="muted m-0">The manual check failed. Please try again.</p>
        ) : null}
      </div>
      <div className="scan-status-actions">
        <button type="button" onClick={() => void start()} disabled={manual === "running"}>
          Check now
        </button>
        <Link href="/health">Scan details</Link>
      </div>
    </div>
  );
}
