import type { BreakerState } from "./breaker.js";
import { OFF_UNTIL_TURNED_ON } from "./one-click.js";

// The health model (RES-013): every subsystem is healthy, degraded or down, with a reason in
// plain words. Pure code over state other packages store: breakers and kill switches (NS-126)
// and board watches (NS-115). packages/db reads that state and calls systemHealth.

export type Health = "healthy" | "degraded" | "down";

export type HealthInput = {
  breakers: (BreakerState & { dependency: string })[];
  switches: { subsystem: string; enabled: boolean; actor: string; reason: string }[];
  // Board watches by id and ATS only: a board's name never goes into a status line.
  // `consecutiveEmpty` (NS-356): polls in a row that answered with no postings at all.
  watches: {
    id: string;
    ats: string;
    status: string;
    consecutiveFailures: number;
    consecutiveEmpty: number;
  }[];
  // The worker process's pools (NS-225 slice 3): each queue's last heartbeat, as seconds before
  // the database's now, and whether the pool was turned on. Absent before any worker ran.
  // Since NS-360 slice 2 the browser pool's beat may also say why sending can't fully run
  // (`readiness`); null or absent when nothing is wrong with its setup.
  workers?: {
    queue: string;
    enabled: boolean;
    secondsSinceSeen: number;
    readiness?: WorkerReadiness | null;
  }[];
  // The stored Gmail and Calendar sign-in (NS-320, NS-360): its state only, never its bytes.
  // Absent when the caller didn't read it.
  google?: "connected" | "broken" | "not_connected";
  // What scoring needs (NS-379): a current resume import and search preferences. Without either,
  // every scoring pass does nothing and new jobs wait unscored. Absent when the caller didn't read it.
  scoring?: { resume: boolean; preferences: boolean };
};

// Why the apply-browser pool can't fully run (NS-360 slice 2), from the worker's own settings:
// sending is on but no browser is named (`no_browser`: nothing can be sent), or the browser named
// is Playwright's headless shell (`headless_shell`: known job sites work, other career sites'
// forms don't, ADR-0042). Since NS-367 also why the pool isn't running while sending may be on:
// creating it threw (`start_failed`), or its setting couldn't be read (`setting_unreadable`). The
// worker_heartbeat CHECK lists the same codes.
export const WORKER_READINESS = [
  "no_browser",
  "headless_shell",
  "start_failed",
  "setting_unreadable",
] as const;
export type WorkerReadiness = (typeof WORKER_READINESS)[number];

// The sending pool's stops Status words by code, not by matching the reason's text (NS-367).
export const POOL_STOP_CAUSES = ["start_failed", "setting_unreadable"] as const;
export type PoolStopCause = (typeof POOL_STOP_CAUSES)[number];

export type SubsystemHealth = {
  subsystem: string;
  // `setup` (NS-360 slice 2): a part that works only once Paul changes a setting.
  kind: "dependency" | "switch" | "board" | "worker" | "connection" | "setup";
  health: Health;
  reason: string;
  // When a paused dependency will be tried again; null otherwise.
  retryAt: Date | null;
  // Why the sending pool stopped (NS-367), on that part only; absent otherwise.
  cause?: PoolStopCause;
  // Whether a switch that starts off (`OFF_UNTIL_TURNED_ON`, NS-522) is on, on that part only:
  // off is its normal state, so it stays healthy and this is how Status tells the two apart.
  on?: boolean;
};

export type SystemHealth = { overall: Health; subsystems: SubsystemHealth[] };

// Breakers store an error name only, but this text ends up on screen: show it only when it is
// a plain identifier (TimeoutError, RateLimited), never anything that looks like a message.
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

function fromBreaker(b: HealthInput["breakers"][number]): SubsystemHealth {
  const base = { subsystem: b.dependency, kind: "dependency" as const, retryAt: b.retryAt };
  if (b.status === "open") {
    const error = b.lastError && ERROR_NAME.test(b.lastError) ? ` (${b.lastError})` : "";
    return { ...base, health: "down", reason: `Paused after repeated failures${error}` };
  }
  if (b.status === "half_open") {
    // half_open retryAt is when the probe counts as lost, not a retry time: not shown.
    return {
      ...base,
      health: "degraded",
      reason: "Trying again with one test call",
      retryAt: null,
    };
  }
  return { ...base, health: "healthy", reason: "Working", retryAt: null };
}

function fromSwitch(s: HealthInput["switches"][number]): SubsystemHealth {
  const base = { subsystem: s.subsystem, kind: "switch" as const, retryAt: null };
  // A switch that starts off is fine either way: off is how it was made (NS-522, ADR-0080).
  if (OFF_UNTIL_TURNED_ON.includes(s.subsystem)) {
    return {
      ...base,
      health: "healthy",
      reason: s.enabled ? "Switched on" : "Off until you turn it on",
      on: s.enabled,
    };
  }
  if (s.enabled) return { ...base, health: "healthy", reason: "Switched on" };
  // A switched-off subsystem isn't running, so it is down, by choice (spec open question).
  const who = s.actor === "user" ? "you" : "Northstar";
  const why = s.reason.trim() === "" ? "" : `: ${s.reason.trim()}`;
  return { ...base, health: "down", reason: `Switched off by ${who}${why}` };
}

function fromWatch(w: HealthInput["watches"][number]): SubsystemHealth {
  const base = { subsystem: `board:${w.ats}:${w.id}`, kind: "board" as const, retryAt: null };
  const n = w.consecutiveFailures;
  // Plain words that point to the page where Paul acts (NS-309), never a command.
  const tries = `${n} ${n === 1 ? "try" : "tries"} that didn't work`;
  if (w.status === "quarantined") {
    return {
      ...base,
      health: "degraded",
      reason: `Checking this company's job board only once a day or less after ${tries}. Open Companies to watch to check it now`,
    };
  }
  if (w.status === "backing_off") {
    return {
      ...base,
      health: "degraded",
      reason: `Checking this company's job board less often after ${tries}`,
    };
  }
  // A board that answers but shows no jobs, poll after poll, may have moved or changed shape
  // (NS-356): flagged for Paul, still polled on its tier, never quarantined.
  if (w.consecutiveEmpty >= EMPTY_AFTER) {
    return {
      ...base,
      health: "degraded",
      reason: `This company's job board has shown no jobs ${w.consecutiveEmpty} times in a row. It may have moved. Open Companies to watch to check it`,
    };
  }
  return { ...base, health: "healthy", reason: "Reading" };
}

// Polls in a row with no postings before a board is flagged (NS-356). A real board can be empty
// for a while, so a few empty polls are normal; five at tier 3 is five hours.
export const EMPTY_AFTER = 5;

// A pool beats every 30 s (apps/worker); three minutes of silence means it isn't running.
export const WORKER_STALE_SECONDS = 180;

// Plain words for how long ago, in whole minutes once past one.
function ago(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "under a minute ago";
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  return `${Math.floor(minutes / 60)} hours ago`;
}

const POOL_STOP_REASONS: Record<PoolStopCause, string> = {
  start_failed: "Send applications you approved is on, but its browser won't start",
  setting_unreadable: "Northstar can't read whether sending is on, so it stopped sending",
};

function fromWorker(w: NonNullable<HealthInput["workers"]>[number]): SubsystemHealth {
  const base = { subsystem: `worker:${w.queue}`, kind: "worker" as const, retryAt: null };
  const stale = w.secondsSinceSeen > WORKER_STALE_SECONDS;
  const notRunning = {
    ...base,
    health: "down" as const,
    reason: `Not running: last seen ${ago(w.secondsSinceSeen)}`,
  };
  const setup = { ...base, kind: "setup" as const };
  // Sending is on, but the pool can't start without a browser (NS-360 slice 2): a fault Paul fixes
  // in his settings, so it is never read as "turned off". A worker gone quiet says that first.
  if (w.readiness === "no_browser") {
    if (stale) return notRunning;
    return {
      ...setup,
      health: "down",
      reason: "Send applications you approved is on, but no browser is set up for it",
    };
  }
  // Sending may be on, but the pool isn't running (NS-367): never read as "turned off". A worker
  // gone quiet says that first.
  if (w.readiness === "start_failed" || w.readiness === "setting_unreadable") {
    if (stale) return notRunning;
    return {
      ...base,
      health: "down",
      reason: POOL_STOP_REASONS[w.readiness],
      cause: w.readiness,
    };
  }
  // Turned off by Paul's setting (WORKER_APPLY_BROWSER): not a fault, so not a red mark.
  if (!w.enabled)
    return { ...base, health: "healthy", reason: "Turned off in Northstar's settings" };
  if (stale) return notRunning;
  // Known job sites still work: only other career sites' forms can't be filled.
  if (w.readiness === "headless_shell") {
    return {
      ...setup,
      health: "degraded",
      reason: "Running, but its browser can't fill forms on other career sites",
    };
  }
  return { ...base, health: "healthy", reason: "Running" };
}

// The part's code (NS-360): one stored sign-in for both Gmail and Calendar.
export const GOOGLE_GRANT_PART = "google:grant";

// Connecting is Paul's choice (ADR-0040), so one never connected is no part at all: listing it
// among the working parts would say it works. A broken one is down: new email and interviews wait
// until he connects again.
function fromGoogle(state: "connected" | "broken"): SubsystemHealth {
  const base = { subsystem: GOOGLE_GRANT_PART, kind: "connection" as const, retryAt: null };
  if (state === "broken") {
    return {
      ...base,
      health: "down",
      reason:
        "Google stopped letting Northstar read your Gmail and Calendar. Connect them again in Settings",
    };
  }
  return { ...base, health: "healthy", reason: "Connected" };
}

// The parts that say scoring can't run (NS-379), one per missing input, so each names its own fix.
export const SCORING_RESUME_PART = "scoring:resume";
export const SCORING_PREFERENCES_PART = "scoring:preferences";

// Degraded, never down: Northstar keeps finding and saving jobs, it just can't score them yet.
// Only a missing input is a part: once both are there, scoring says nothing.
function fromScoring(scoring: NonNullable<HealthInput["scoring"]>): SubsystemHealth[] {
  const base = { kind: "setup" as const, health: "degraded" as const, retryAt: null };
  return [
    ...(scoring.resume
      ? []
      : [
          {
            ...base,
            subsystem: SCORING_RESUME_PART,
            reason: "Northstar can't score new jobs until you add your resume",
          },
        ]),
    ...(scoring.preferences
      ? []
      : [
          {
            ...base,
            subsystem: SCORING_PREFERENCES_PART,
            reason: "Northstar can't score new jobs until you say what jobs you want",
          },
        ]),
  ];
}

const RANK: Record<Health, number> = { down: 0, degraded: 1, healthy: 2 };

export function systemHealth(input: HealthInput): SystemHealth {
  const subsystems = [
    ...input.breakers.map(fromBreaker),
    ...input.switches.map(fromSwitch),
    ...input.watches.map(fromWatch),
    ...(input.workers ?? []).map(fromWorker),
    ...(input.google === undefined || input.google === "not_connected"
      ? []
      : [fromGoogle(input.google)]),
    ...(input.scoring === undefined ? [] : fromScoring(input.scoring)),
  ].sort((a, b) => RANK[a.health] - RANK[b.health] || a.subsystem.localeCompare(b.subsystem));
  // One subsystem down never makes the whole system "down" (ADR-0007: the rest keeps working).
  // Overall "down" means the state can't be read at all, which the reader reports by throwing.
  const overall: Health = subsystems.every((s) => s.health === "healthy") ? "healthy" : "degraded";
  return { overall, subsystems };
}
