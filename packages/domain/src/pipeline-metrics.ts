import type { ApplicationStatus } from "./application-status.js";
import type { SubmittedVia } from "./origin.js";
import { wilson } from "./stats.js";

// Pipeline metrics (NS-208, DSH-002, DSH-004): the funnel, time in stage and response rates by
// source, fit band and time to apply, from each application's status moves. Plain code, no I/O.
// A rate with fewer than MIN_SAMPLE data points is "not enough data", never a percentage (DX-003).

export const MIN_SAMPLE = 20;

export type FitBandKey = "queue" | "suggest" | "skip";

export type ApplicationHistory = {
  createdAt: Date;
  // The job's ATS, or null for none.
  source: string | null;
  fitBand: FitBandKey | null;
  // When the job was posted (or first seen), or null when unknown.
  postedAt: Date | null;
  // Status moves, oldest first.
  moves: { to: ApplicationStatus; at: Date }[];
  // How it went out (NS-414): the newest `submittedVia` its events carry, or null. Absent reads
  // as null.
  submittedVia?: SubmittedVia | null;
  // Which resume its newest stored package sends (NS-414), or null with no package.
  variant?: ResumeVariant | null;
};

// Which resume a package sent (NS-414): the tailored page as built, one Claude reworded and code
// checked (NS-187), or a package Paul edited before approving it (NS-203). An edit wins: what went
// out was then his.
export const RESUME_VARIANTS = ["tailored", "reworded", "edited"] as const;
export type ResumeVariant = (typeof RESUME_VARIANTS)[number];

export type Rate = {
  k: number;
  n: number;
  // False below MIN_SAMPLE: then rate, low and high are null.
  enough: boolean;
  rate: number | null;
  low: number | null;
  high: number | null;
};

export const FUNNEL_STAGES = [
  "discovered",
  "applied",
  "responded",
  "interviewing",
  "offer",
] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export type Median = { days: number | null; n: number };
export type Group = { key: string; rate: Rate };

export type PipelineMetrics = {
  funnel: { stage: FunnelStage; count: number; fromPrevious: Rate | null }[];
  timeInStage: { toApply: Median; toResponse: Median };
  responseBy: { source: Group[]; band: Group[]; timeToApply: Group[] };
};

const DAY_MS = 24 * 60 * 60 * 1000;
// A reply from the employer, good or bad. Ghosted and withdrawn are not replies.
const RESPONSES: ReadonlySet<ApplicationStatus> = new Set(["in_process", "offer", "rejected"]);
// An offer counts as interviewing too, even without a recorded `in_process`: so offer ⊆
// interviewing ⊆ responded, and no step's rate can go above 1.
const INTERVIEWING: ReadonlySet<ApplicationStatus> = new Set(["in_process", "offer"]);

export function rate(k: number, n: number): Rate {
  if (n < MIN_SAMPLE) return { k, n, enough: false, rate: null, low: null, high: null };
  const [low, high] = wilson(k, n);
  return { k, n, enough: true, rate: k / n, low, high };
}

function median(values: number[]): Median {
  if (values.length === 0) return { days: null, n: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const days =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  // Tenths of a day are as precise as anyone reads a median.
  return { days: Math.round(days * 10) / 10, n: values.length };
}

// The first move to one of these statuses at or after `after`, if any.
function firstAt(
  h: ApplicationHistory,
  statuses: ReadonlySet<ApplicationStatus>,
  after?: Date,
): Date | null {
  const move = h.moves.find(
    (m) => statuses.has(m.to) && (after === undefined || m.at.getTime() >= after.getTime()),
  );
  return move?.at ?? null;
}

// Under 1 day, 1–3 days, over 3 days from posting to applying, or unknown.
export function timeToApplyBucket(postedAt: Date | null, appliedAt: Date): string {
  if (postedAt === null) return "unknown";
  const days = (appliedAt.getTime() - postedAt.getTime()) / DAY_MS;
  if (days < 1) return "under_1d";
  if (days <= 3) return "1_3d";
  return "over_3d";
}

const BUCKET_ORDER = ["under_1d", "1_3d", "over_3d", "unknown"];
const BAND_ORDER = ["queue", "suggest", "skip", "unscored"];

// Response rate per key, in the given order first and then alphabetically.
function groups(
  rows: { key: string; responded: boolean }[],
  order: readonly string[] = [],
): Group[] {
  const by = new Map<string, { k: number; n: number }>();
  for (const r of rows) {
    const g = by.get(r.key) ?? { k: 0, n: 0 };
    g.n++;
    if (r.responded) g.k++;
    by.set(r.key, g);
  }
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
  };
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, g]) => ({ key, rate: rate(g.k, g.n) }));
}

export function pipelineMetrics(histories: readonly ApplicationHistory[]): PipelineMetrics {
  const applied: { h: ApplicationHistory; at: Date; respondedAt: Date | null }[] = [];
  let interviewing = 0;
  let offers = 0;
  for (const h of histories) {
    const at = firstAt(h, new Set(["submitted"]));
    if (at === null) continue;
    applied.push({ h, at, respondedAt: firstAt(h, RESPONSES, at) });
    if (firstAt(h, INTERVIEWING, at) !== null) interviewing++;
    if (firstAt(h, new Set(["offer"]), at) !== null) offers++;
  }
  const responded = applied.filter((a) => a.respondedAt !== null).length;
  const counts = [histories.length, applied.length, responded, interviewing, offers];
  const funnel = FUNNEL_STAGES.map((stage, i) => {
    const count = counts[i] ?? 0;
    const previous = i === 0 ? null : (counts[i - 1] ?? 0);
    return { stage, count, fromPrevious: previous === null ? null : rate(count, previous) };
  });
  return {
    funnel,
    timeInStage: {
      toApply: median(applied.map((a) => (a.at.getTime() - a.h.createdAt.getTime()) / DAY_MS)),
      toResponse: median(
        applied.flatMap((a) =>
          a.respondedAt === null ? [] : [(a.respondedAt.getTime() - a.at.getTime()) / DAY_MS],
        ),
      ),
    },
    responseBy: {
      source: groups(
        applied.map((a) => ({ key: a.h.source ?? "other", responded: a.respondedAt !== null })),
      ),
      band: groups(
        applied.map((a) => ({
          key: a.h.fitBand ?? "unscored",
          responded: a.respondedAt !== null,
        })),
        BAND_ORDER,
      ),
      timeToApply: groups(
        applied.map((a) => ({
          key: timeToApplyBucket(a.h.postedAt, a.at),
          responded: a.respondedAt !== null,
        })),
        BUCKET_ORDER,
      ),
    },
  };
}

// "Your results" (NS-414): what Northstar did for Paul, from the same histories. An estimate of
// the time saved uses a fixed figure per application Northstar sent, never a measurement: it is
// said as an estimate wherever it is shown.
export const MINUTES_PER_APPLICATION = 20;

// Northstar sent it: a rule Paul set, or his approval in Northstar. Applying by hand (a handoff
// finished outside, or a site he applies to himself) doesn't count toward time saved.
const SENT_BY_NORTHSTAR: ReadonlySet<SubmittedVia> = new Set(["auto", "approved"]);

export type ResultGroup = { key: string; replies: Rate; interviews: Rate };

export type Results = {
  // Since Monday of this week where Paul lives, as YYYY-MM-DD, and the applications that went out since.
  week: { since: string; sent: number; byNorthstar: number; auto: number };
  // Every application Northstar sent, and the minutes that saved at the fixed figure.
  saved: { applications: number; minutes: number; perApplication: number };
  // Reply and interview rates among applications sent, by job site and by resume.
  bySource: ResultGroup[];
  byVariant: ResultGroup[];
};

// Reply and interview rate per key, in the given order first and then alphabetically.
function resultGroups(
  rows: { key: string; replied: boolean; interviewed: boolean }[],
  order: readonly string[] = [],
): ResultGroup[] {
  const by = new Map<string, { n: number; replied: number; interviewed: number }>();
  for (const r of rows) {
    const g = by.get(r.key) ?? { n: 0, replied: 0, interviewed: 0 };
    g.n++;
    if (r.replied) g.replied++;
    if (r.interviewed) g.interviewed++;
    by.set(r.key, g);
  }
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
  };
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, g]) => ({
      key,
      replies: rate(g.replied, g.n),
      interviews: rate(g.interviewed, g.n),
    }));
}

// The parts of an instant's wall-clock time in a time zone, Monday = 0.
function zonedParts(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const num = (type: string) => Number(get(type));
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour"),
    minute: num("minute"),
    second: num("second"),
    weekday,
  };
}

// How far a zone's wall clock is ahead of UTC at an instant, in milliseconds.
function zoneOffset(at: number, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // The parts carry whole seconds only, so the instant's milliseconds are dropped to match.
  return wall - Math.floor(at / 1000) * 1000;
}

// This week's Monday where Paul lives (NS-425): its date as YYYY-MM-DD and the instant its
// midnight starts. An unknown zone falls back to UTC, never throws.
export function weekStartIn(now: Date, timeZone: string): { since: string; startMs: number } {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const p = zonedParts(now.getTime(), zone);
  const monday = Date.UTC(p.year, p.month - 1, p.day - p.weekday);
  // Midnight on the wall clock, less the offset; once more with the offset at that instant, so a
  // clock change between now and Monday is counted.
  let startMs = monday - zoneOffset(now.getTime(), zone);
  startMs = monday - zoneOffset(startMs, zone);
  return { since: new Date(monday).toISOString().slice(0, 10), startMs };
}

// `timeZone` is Paul's own (NS-425): the week starts on his Monday, not UTC's.
export function results(
  histories: readonly ApplicationHistory[],
  now: Date,
  timeZone = "UTC",
): Results {
  const { since, startMs: weekStart } = weekStartIn(now, timeZone);
  const week = { since, sent: 0, byNorthstar: 0, auto: 0 };
  let byNorthstar = 0;
  const rows: {
    source: string;
    variant: ResumeVariant | null;
    replied: boolean;
    interviewed: boolean;
  }[] = [];
  for (const h of histories) {
    const at = firstAt(h, new Set(["submitted"]));
    if (at === null) continue;
    const via = h.submittedVia ?? null;
    const northstar = via !== null && SENT_BY_NORTHSTAR.has(via);
    if (northstar) byNorthstar++;
    if (at.getTime() >= weekStart && at.getTime() <= now.getTime()) {
      week.sent++;
      if (northstar) week.byNorthstar++;
      if (via === "auto") week.auto++;
    }
    rows.push({
      source: h.source ?? "other",
      variant: h.variant ?? null,
      replied: firstAt(h, RESPONSES, at) !== null,
      interviewed: firstAt(h, INTERVIEWING, at) !== null,
    });
  }
  return {
    week,
    saved: {
      applications: byNorthstar,
      minutes: byNorthstar * MINUTES_PER_APPLICATION,
      perApplication: MINUTES_PER_APPLICATION,
    },
    bySource: resultGroups(rows.map((r) => ({ ...r, key: r.source }))),
    // An application with no stored package (applied outside Northstar) has no resume to compare.
    byVariant: resultGroups(
      rows.flatMap((r) => (r.variant === null ? [] : [{ ...r, key: r.variant }])),
      RESUME_VARIANTS,
    ),
  };
}
