import { MIN_SAMPLE } from "./pipeline-metrics.js";
import { nearestRank } from "./submission-latency.js";

// How long a person's check takes (NS-602 slice 2): for each stop at a check only Paul can pass
// (a person check, a code, a sign-in, an account step), the time from the card opening to the
// card closing, and how many closed because the application went out. Plain code over stored
// times; nothing is stored. Counts and minutes only.

// The window read, as the other metrics read theirs.
export const CHECK_TIME_WINDOW_DAYS = 30;

// The stops a person must pass (CHALLENGE_REASONS in packages/db).
export const CHECK_REASONS = ["captcha", "mfa", "login", "account"] as const;
export type CheckReason = (typeof CHECK_REASONS)[number];

// How a card closed that counts as sent: Paul's "I submitted it", or a checked receipt email
// (NS-427). Every other close (gave up, prepared again, an account made) did not send.
const SENT_OUTCOMES: ReadonlySet<string> = new Set(["submitted", "mail_confirmed"]);

// One check stop: when its card opened and, once closed, when and how.
export type CheckStopRow = {
  reason: CheckReason;
  openedAt: Date;
  closedAt: Date | null;
  outcome: string | null;
};

// Below MIN_SAMPLE only the count shows (DX-003).
export type CheckTimeStat = {
  n: number;
  enough: boolean;
  p50Minutes: number | null;
  p90Minutes: number | null;
};

export type CheckTimeSummary = {
  // Every closed card, however it closed.
  closed: CheckTimeStat;
  // Closed cards whose application went out, on their own.
  sent: CheckTimeStat;
  // Cards still open now.
  open: number;
};

// Whole minutes are as precise as anyone reads these.
const minutes = (ms: number) => Math.round(ms / 60_000);

function stat(values: number[]): CheckTimeStat {
  const n = values.length;
  if (n < MIN_SAMPLE) return { n, enough: false, p50Minutes: null, p90Minutes: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n,
    enough: true,
    p50Minutes: nearestRank(sorted, 0.5),
    p90Minutes: nearestRank(sorted, 0.9),
  };
}

export function checkTimeSummary(rows: readonly CheckStopRow[]): CheckTimeSummary {
  const closed: number[] = [];
  const sent: number[] = [];
  let open = 0;
  for (const row of rows) {
    if (row.closedAt === null) {
      open += 1;
      continue;
    }
    const ms = row.closedAt.getTime() - row.openedAt.getTime();
    // A close before its opening can't be: left out, never counted as no time at all.
    if (ms < 0) continue;
    closed.push(minutes(ms));
    if (row.outcome !== null && SENT_OUTCOMES.has(row.outcome)) sent.push(minutes(ms));
  }
  return { closed: stat(closed), sent: stat(sent), open };
}
