import type { ApplicationStatus } from "./application-status.js";

// How long Northstar's own working stretches usually take (NS-337 slice 2), for "about N minutes
// left". Plain code over stored status moves: getting an application ready (from the move into
// `queued` to the move into `awaiting_approval`) and sending it (from the move into `submitting` to
// the next move). The median of the newest runs, at least MIN_RUNS of them; with fewer, a fixed
// starting guess. Never a promise: the page only says "about", and "taking longer" once it's past.

export type StepStretch = "prepare" | "send";

// A stretch's usual length until there are enough past runs to measure (minutes).
export const STARTING_GUESS_MINUTES: Readonly<Record<StepStretch, number>> = {
  prepare: 5,
  send: 3,
};
// Fewer runs than this say too little about Paul's own setup.
export const MIN_RUNS = 3;
// Only the newest runs count, so a change in how Northstar works shows soon.
export const RECENT_RUNS = 20;
// A run longer than this stopped somewhere (a pause, a retry hours later): not a usual length.
const LONGEST_RUN_MINUTES = 6 * 60;

export type StatusMove = { to: ApplicationStatus; at: Date };

// Each stretch's runs in one application's moves (oldest first), in minutes.
function runsOf(
  moves: readonly StatusMove[],
): Record<StepStretch, { end: Date; minutes: number }[]> {
  const runs: Record<StepStretch, { end: Date; minutes: number }[]> = { prepare: [], send: [] };
  let queuedAt: Date | null = null;
  let sendingAt: Date | null = null;
  const add = (stretch: StepStretch, start: Date, end: Date) => {
    const minutes = (end.getTime() - start.getTime()) / 60_000;
    if (minutes >= 0 && minutes <= LONGEST_RUN_MINUTES) runs[stretch].push({ end, minutes });
  };
  for (const m of moves) {
    if (sendingAt !== null) {
      add("send", sendingAt, m.at);
      sendingAt = null;
    }
    if (m.to === "queued") queuedAt = m.at;
    else if (m.to === "awaiting_approval" && queuedAt !== null) {
      add("prepare", queuedAt, m.at);
      queuedAt = null;
    }
    if (m.to === "submitting") sendingAt = m.at;
  }
  return runs;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

// Each stretch's usual length in whole minutes (at least 1), and whether it was measured.
export function usualStepMinutes(
  histories: readonly { moves: readonly StatusMove[] }[],
): Record<StepStretch, { minutes: number; measured: boolean }> {
  const all: Record<StepStretch, { end: Date; minutes: number }[]> = { prepare: [], send: [] };
  for (const h of histories) {
    const runs = runsOf(h.moves);
    all.prepare.push(...runs.prepare);
    all.send.push(...runs.send);
  }
  const usual = (stretch: StepStretch) => {
    const recent = all[stretch]
      .sort((a, b) => b.end.getTime() - a.end.getTime())
      .slice(0, RECENT_RUNS)
      .map((r) => r.minutes);
    return recent.length >= MIN_RUNS
      ? { minutes: Math.max(1, Math.round(median(recent))), measured: true }
      : { minutes: STARTING_GUESS_MINUTES[stretch], measured: false };
  };
  return { prepare: usual("prepare"), send: usual("send") };
}
