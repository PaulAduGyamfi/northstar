import type { SubmissionAts } from "./apply-package.js";
import { MIN_SAMPLE } from "./pipeline-metrics.js";

// How long a submission takes, by tier (NS-547, VECTRA Phase 1 item 4, OBV-004). Plain code, no
// I/O. The rows come from the apply ledger, whose start and finish both use the database clock.
// Codes, counts and seconds only: never a label, value, URL or host.

// Tier 0 is a job site's own API, which Northstar never submits through today (every adapter
// drives a browser). Tier 1 is a recorded adapter for a known site; tier 2 is the general filler.
export const TIERS = ["api", "compiled", "fallback"] as const;
export type Tier = (typeof TIERS)[number];

// The recorded adapters (`APPLY_ATS`) are tier 1 and the general filler is tier 2. Its own list,
// not `APPLY_ATS`: a new site joins a tier only when someone decides it does.
// Typed over every ledger code, so a new one fails typecheck here until it is given a tier.
const TIER_OF: Readonly<Record<SubmissionAts, Tier>> = {
  greenhouse: "compiled",
  lever: "compiled",
  ashby: "compiled",
  smartrecruiters: "compiled",
  generic: "fallback",
};

const isSubmissionAts = (ats: string): ats is SubmissionAts => Object.hasOwn(TIER_OF, ats);

// An unknown code has no tier, so it is left out rather than guessed.
export function tierOf(ats: string): Tier | null {
  return isSubmissionAts(ats) ? TIER_OF[ats] : null;
}

// The days the metrics page looks back over (NS-547): recent enough to show today's sending.
export const LATENCY_WINDOW_DAYS = 30;

export type LatencyRow = {
  ats: string;
  status: string;
  reason: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

// `stopped` is a needs_human ending: the run handed the application to Paul.
export const LATENCY_OUTCOMES = ["submitted", "stopped"] as const;
export type LatencyOutcome = (typeof LATENCY_OUTCOMES)[number];

// Below MIN_SAMPLE a group gives its count only (DX-003): no percentile from a handful of runs.
export type LatencyStat = {
  n: number;
  enough: boolean;
  p50Seconds: number | null;
  p90Seconds: number | null;
};

export type LatencyGroup = Record<LatencyOutcome, LatencyStat>;

export type LatencySummary = {
  // Every tier, always, in TIERS order. `noPath` is true for a tier Northstar can't send by.
  tiers: { tier: Tier; noPath: boolean; outcomes: LatencyGroup }[];
  // Each site that has rows, by code, sorted.
  sites: { ats: SubmissionAts; tier: Tier; outcomes: LatencyGroup }[];
  // Rows left out because their times can't be trusted (a finish before the start).
  skipped: number;
};

// The tiers that have a path today.
const HAS_PATH: ReadonlySet<Tier> = new Set(Object.values(TIER_OF));

// Nearest rank: the smallest value with at least p of the values at or below it. Deterministic,
// and always a real run's time, never an interpolated one.
export function nearestRank(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? null;
}

function stat(seconds: number[]): LatencyStat {
  const n = seconds.length;
  if (n < MIN_SAMPLE) return { n, enough: false, p50Seconds: null, p90Seconds: null };
  const sorted = [...seconds].sort((a, b) => a - b);
  return {
    n,
    enough: true,
    p50Seconds: nearestRank(sorted, 0.5),
    p90Seconds: nearestRank(sorted, 0.9),
  };
}

type Buckets = Record<LatencyOutcome, number[]>;
const emptyBuckets = (): Buckets => ({ submitted: [], stopped: [] });
const group = (b: Buckets): LatencyGroup => ({
  submitted: stat(b.submitted),
  stopped: stat(b.stopped),
});

// needs_human endings whose times aren't a run's: the sweep's close and a stop before the browser.
const NOT_RUNS: ReadonlySet<string> = new Set(["outcome_unknown", "status_conflict"]);

// Which outcome a finished row counts under, or null for one that doesn't count.
function outcomeOf(row: LatencyRow): LatencyOutcome | null {
  if (row.finishedAt === null) return null;
  if (row.status === "submitted") return "submitted";
  // The stale sweep closes a crashed run's claim as outcome_unknown, so its finish is the sweep's
  // time, not the run's: counting it would read a crash as a slow submission.
  // A status_conflict stop ends before the browser opens: it isn't a run, and counting its few
  // milliseconds would pull the stopped times toward zero.
  if (row.status === "needs_human" && !NOT_RUNS.has(row.reason ?? "")) return "stopped";
  return null;
}

export function latencySummary(rows: readonly LatencyRow[]): LatencySummary {
  const byTier = new Map<Tier, Buckets>(TIERS.map((t) => [t, emptyBuckets()]));
  const bySite = new Map<SubmissionAts, Buckets>();
  let skipped = 0;
  for (const row of rows) {
    if (!isSubmissionAts(row.ats)) continue;
    const ats = row.ats;
    const tier = TIER_OF[ats];
    const outcome = outcomeOf(row);
    if (outcome === null || row.finishedAt === null) continue;
    const ms = row.finishedAt.getTime() - row.startedAt.getTime();
    // One clock makes this impossible, so a row that does it is wrong and is counted, not shown.
    if (!Number.isFinite(ms) || ms < 0) {
      skipped += 1;
      continue;
    }
    const seconds = ms / 1000;
    byTier.get(tier)?.[outcome].push(seconds);
    const site = bySite.get(ats) ?? emptyBuckets();
    site[outcome].push(seconds);
    bySite.set(ats, site);
  }
  return {
    tiers: TIERS.map((tier) => ({
      tier,
      noPath: !HAS_PATH.has(tier),
      outcomes: group(byTier.get(tier) ?? emptyBuckets()),
    })),
    sites: [...bySite.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ats, b]) => ({ ats, tier: TIER_OF[ats], outcomes: group(b) })),
    skipped,
  };
}
