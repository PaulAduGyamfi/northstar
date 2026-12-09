// The worker process's heartbeats (NS-225 slice 3, RES-013): every pool records a beat at start
// and every 30 s while the process runs, so Health shows a pool that stopped. A failed beat is
// only logged (by error class): the next one tries again, and a database down long enough shows
// as the pool not running, which is the honest reading.

import type { WorkerReadiness } from "@northstar/domain";
import { isHeadlessShell } from "./browser-path.js";
import type { BrowserPoolState } from "./browser-pool.js";

export const HEARTBEAT_MS = 30_000;

export type Beat = {
  queue: "pipeline" | "apply-browser";
  enabled: boolean;
  startedAt: Date;
  // Why the browser pool can't fully run (NS-360 slice 2), for Status; absent or null otherwise.
  readiness?: WorkerReadiness | null;
};

// The browser pool's readiness from its state and WORKER_CHROMIUM_PATH (NS-360 slice 2), so Status
// can say what to fix without reading any file. Sending on with no browser named can send nothing;
// Playwright's headless shell sends on known job sites but can't fill other career sites' forms
// (ADR-0042). The path's text only: the file is never run, and the path never leaves the worker.
export function browserReadiness(
  state: BrowserPoolState | null,
  chromiumPath: string | null,
): WorkerReadiness | null {
  if (state === "no_chromium") return "no_browser";
  // Sending may be on, but the pool isn't running (NS-367): Status says why, never "turned off".
  if (state === "start_failed" || state === "setting_unreadable") return state;
  if (chromiumPath !== null && isHeadlessShell(chromiumPath)) return "headless_shell";
  return null;
}

export type HeartbeatDeps = {
  record: (beat: Beat) => Promise<void>;
  // setInterval / clearInterval; tests pass fake timers.
  every: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  onError: (errorClass: string) => void;
};

// Starts beating for each pool; `stop` ends it. Beats never overlap: a beat still in flight
// when the next is due is skipped. `beats` may be a function, read at each beat, for a pool that
// starts and stops while the process runs (the browser pool since NS-319 slice 2).
export function startHeartbeats(
  beats: readonly Beat[] | (() => readonly Beat[]),
  deps: HeartbeatDeps,
): { stop: () => void } {
  let inFlight = false;
  const beatAll = () => {
    if (inFlight) return;
    inFlight = true;
    const now = typeof beats === "function" ? beats() : beats;
    void Promise.all(
      now.map((b) =>
        deps.record(b).catch((error: unknown) => {
          // The class name only, kept to a plain identifier: a library that ever put free text
          // in `name` still can't reach the log.
          const name = error instanceof Error ? error.name : "";
          deps.onError(/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "unknown");
        }),
      ),
    ).finally(() => {
      inFlight = false;
    });
  };
  beatAll();
  const handle = deps.every(beatAll, HEARTBEAT_MS);
  return { stop: () => deps.cancel(handle) };
}
