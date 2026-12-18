// Plain code for the stale-claim sweep (NS-220): checks the workflow's input once, at start, and
// names a failed pass's dead letter. No Temporal APIs, so it is tested without a server.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const DEFAULT_SWEEP_INTERVAL_MINUTES = 5;
// A day at most: a longer gap would leave dead claims holding ATS lanes for too long.
const MAX_SWEEP_INTERVAL_MINUTES = 24 * 60;

export type SweepPlan =
  | { ok: true; candidateIds: string[]; minutes: number }
  | { ok: false; problem: string };

// The candidates and the interval, or why the input can't run. A bad id or interval stops the
// workflow before its first pass, rather than one bad id stopping every candidate mid-run, or a
// zero interval sweeping the database in a tight loop.
// The package decision relay (NS-213 slice 2) checks its input the same way, with its own default.
export function planSweep(
  input: { candidateIds: string[]; intervalMinutes?: number },
  defaultMinutes: number = DEFAULT_SWEEP_INTERVAL_MINUTES,
): SweepPlan {
  if (input.candidateIds.length === 0) return { ok: false, problem: "no candidates" };
  const bad = input.candidateIds.findIndex((id) => !UUID.test(id));
  if (bad >= 0) return { ok: false, problem: `candidate ${bad} is not a uuid` };
  const minutes = input.intervalMinutes ?? defaultMinutes;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SWEEP_INTERVAL_MINUTES) {
    return { ok: false, problem: "intervalMinutes must be a whole number from 1 to 1440" };
  }
  return { ok: true, candidateIds: [...new Set(input.candidateIds)], minutes };
}

// The dead letter's key for one failed pass: the workflow run and the pass number name it, so a
// retried write stores one letter, and no clock is read inside the workflow.
export const failureKey = (runId: string, pass: number): string => `stale_sweep:${runId}:${pass}`;

// The relay's dead letter (NS-213 slice 2): one per workflow run, so a failure that lasts writes
// one letter per run of 100 passes, not one a minute.
export const relayFailureKey = (runId: string): string => `signal_relay:${runId}`;

// The handoff notifier's dead-letter key for a failing pass (NS-193 slice 3): one per run.
export const notifyFailureKey = (runId: string): string => `push_notify:${runId}`;

// The job pipeline starter's dead-letter key for a failing pass (NS-280 slice 3): one per run.
export const starterFailureKey = (runId: string): string => `pipeline_start:${runId}`;

// The board poll's dead-letter key for a failing pass (NS-294): one per run.
export const boardPollFailureKey = (runId: string): string => `board_poll:${runId}`;

// The daily discovery loop's dead-letter key for a failing pass (NS-382): one per pass. A run
// lasts about 100 days, so a key per run would keep every failure after the first silent.
export const discoverySeedFailureKey = (runId: string, pass: number): string =>
  `discovery_seed:${runId}:${pass}`;

// The posting liveness loop's dead-letter key for a failing pass (#794 item 31): one per pass, as
// the discovery loop's, so a later failure in a long run still shows.
export const postingCheckFailureKey = (runId: string, pass: number): string =>
  `posting_check:${runId}:${pass}`;

// The job-data provider's poll dead-letter key for a failing pass (NS-527): one per pass, since a
// run of 100 passes at six hours lasts weeks.
export const providerPollFailureKey = (runId: string, pass: number): string =>
  `provider_poll:${runId}:${pass}`;

// The prep planning loop's dead-letter key for a failing pass (NS-355 slice 2): one per run.
export const prepPlanFailureKey = (runId: string): string => `prep_plan:${runId}`;

// The Gmail and Calendar reads' dead-letter key for a failing pass (NS-320 slice 3): one per run
// and kind.
export const googleReadsFailureKey = (what: string, runId: string): string =>
  `google_reads:${what}:${runId}`;
// A stored grant the worker can't open: one letter per run, apart from a failed pass's.
export const googleReadsUnreadableKey = (what: string, runId: string): string =>
  `google_reads:${what}:${runId}:unreadable`;
// Google refused a read (NS-357): one letter per run, apart from the others.
export const googleReadsRefusedKey = (what: string, runId: string): string =>
  `google_reads:${what}:${runId}:refused`;

// The writes with the stored write grant (NS-415 slice 3): a failing pass's letter, and a grant the
// worker can't open, each one per run and kind.
export const googleWritesFailureKey = (what: string, runId: string): string =>
  `google_writes:${what}:${runId}`;
export const googleWritesUnreadableKey = (what: string, runId: string): string =>
  `google_writes:${what}:${runId}:unreadable`;
