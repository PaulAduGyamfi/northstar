import { z } from "zod";
import { ROUTES } from "./plain-words";

// Model spend on Health (NS-219, RES-009, ADR-0021): the API's spend against the caps and the
// route priorities held back now, in plain words. Which routes each priority covers mirrors the
// routes' own `priority` (low: mail-classify; fresh: job-extract, job-match,
// verification-extract; normal: the rest).

export const SpendBody = z.object({
  todayUsd: z.number(),
  monthUsd: z.number(),
  monthSubmissions: z.number().int().nonnegative().nullable().optional(),
  dailyCapUsd: z.number().nullable(),
  monthlyCapUsd: z.number().nullable(),
  paused: z.array(
    z.object({
      priority: z.enum(["low", "normal", "fresh"]),
      cap: z.enum(["daily", "monthly"]),
    }),
  ),
  // Each route's calls and spend, its own daily cap and whether that cap holds it (NS-362); null
  // when the server couldn't read it.
  routes: z.nullable(
    z.array(
      z.object({
        route: z.string(),
        todayCalls: z.number(),
        todayUsd: z.number(),
        monthCalls: z.number(),
        monthUsd: z.number(),
        dailyCapUsd: z.number().nullable(),
        paused: z.boolean(),
      }),
    ),
  ),
});
export type Spend = z.infer<typeof SpendBody>;

const WORK = {
  low: "Sorting job mail",
  normal: "Drafting and other AI help",
  fresh: "Reading new jobs, matching them and finding sign-in codes",
} as const;

// The share of a cap each priority may reach (ADR-0021's HOLD_AT), in words.
const SHARE = { low: "80% of the", normal: "the", fresh: "125% of the" } as const;
// The same shares as numbers (HOLD_AT in packages/llm; the web app holds no server package).
const HOLD_SHARE = { low: 0.8, normal: 1, fresh: 1.25 } as const;

const dollars = (usd: number) => `$${usd.toFixed(2)}`;

const usageLine = (label: string, spent: number, cap: number | null, kind: string) =>
  cap === null
    ? `${label}: ${dollars(spent)} (no ${kind} limit)`
    : `${label}: ${dollars(spent)} of your ${dollars(cap)} ${kind} limit`;

// A route's work in words (its name is a code nobody reads); an unknown one is "Other AI help".
const workOf = (route: string) =>
  Object.hasOwn(ROUTES, route) ? (ROUTES[route] ?? "Other AI help") : "Other AI help";

// The summary when each kind of help's own limit couldn't be checked.
export const ROUTES_UNKNOWN =
  "Nothing is paused by your total limits. Limits for each kind of help can't be checked now.";

const uses = (n: number) => (n === 1 ? "1 use" : `${n} uses`);

// One line per route (NS-362): what it spent today and this month, and its own limit if it has one.
function routeLine(r: NonNullable<Spend["routes"]>[number]): string {
  const spent = `${workOf(r.route)}: ${dollars(r.todayUsd)} today in ${uses(r.todayCalls)}, ${dollars(r.monthUsd)} this month in ${uses(r.monthCalls)}.`;
  return r.dailyCapUsd === null
    ? spent
    : `${spent} Its own daily limit is ${dollars(r.dailyCapUsd)}.`;
}

// Usage lines, one line per paused priority or route, each route's line, and a one-line summary.
export function spendView(s: Spend): {
  usage: string[];
  paused: string[];
  routes: string[] | null;
  summary: string;
} {
  const paused = s.paused.map(({ priority, cap }) => {
    const when = cap === "daily" ? "Today's" : "This month's";
    // A daily hold lifts tomorrow only if the monthly cap won't still hold this priority then.
    const monthlyHolds =
      s.monthlyCapUsd !== null && s.monthUsd >= s.monthlyCapUsd * HOLD_SHARE[priority];
    // The limits reset at midnight UTC (ADR-0021), which isn't the reader's midnight: say which
    // limit resets, not a clock time (NS-302).
    const resumes = cap === "daily" && !monthlyHolds ? "daily" : "monthly";
    return `${WORK[priority]} is paused: ${when.toLowerCase()} spend reached ${SHARE[priority]} ${cap} limit. It starts again when the ${resumes} limit resets, or sooner if you raise it.`;
  });
  // A route held by its own limit; the daily limits reset together (ADR-0021).
  for (const r of s.routes ?? []) {
    if (!r.paused) continue;
    paused.push(
      `${workOf(r.route)} is paused: it reached its own daily limit. It starts again when the daily limit resets, or sooner if you raise it.`,
    );
  }
  return {
    usage: [
      usageLine("Today", s.todayUsd, s.dailyCapUsd, "daily"),
      usageLine("This month", s.monthUsd, s.monthlyCapUsd, "monthly"),
    ],
    paused,
    routes: s.routes === null ? null : s.routes.map(routeLine),
    // Without the routes' spend, a route's own limit may be holding it: never say nothing is paused.
    summary:
      paused.length > 0
        ? "Some AI help is paused because it reached your spending limit."
        : s.routes === null
          ? ROUTES_UNKNOWN
          : "Nothing is paused.",
  };
}

// ADR-0076 §8. An average over the whole search includes work on jobs never sent.
// Use the meter's integer micro-dollars so rounding cannot change a goal comparison.
const SETUP = new Set(["profile-extract", "story-draft", "positioning-thesis"]);
const micros = (usd: number) => Math.round(usd * 1_000_000);

export function applicationCost(s: Spend): { summary: string; detail: string } {
  const count = s.monthSubmissions;
  const unavailable = {
    summary: "Estimate unavailable",
    detail: "Complete submission and spending records are needed for this month.",
  };
  if (count == null || !s.routes) return unavailable;
  let total = 0;
  let calls = 0;
  let setup = 0;
  let duplicates = 0;
  for (const row of s.routes) {
    const cost = micros(row.monthUsd);
    calls += row.monthCalls;
    total += cost;
    if (SETUP.has(row.route)) setup += cost;
    if (row.route === "job-embed") duplicates += cost;
  }
  // A call may have landed between the two meter reads. Never mix snapshots.
  if (total !== micros(s.monthUsd)) return unavailable;
  const sample = `This month (UTC) · ${count} ${count === 1 ? "application" : "applications"} · ${calls} AI ${calls === 1 ? "call" : "calls"}`;
  if (count < 20) {
    return {
      summary: count === 0 ? "No submissions this month" : "Too few submissions for an estimate",
      detail: `${sample}. The estimate appears after 20 submissions.`,
    };
  }
  const average = (amount: number) =>
    amount > 0 && amount < 1000 * count
      ? "under $0.001"
      : `$${(amount / 1_000_000 / count).toFixed(3)}`;
  const goal = total <= 50_000 * count ? "within" : "above";
  // A tiny overage can round back to exactly five cents.
  const display = average(total);
  const headline = goal === "above" && display === "$0.050" ? `Just over ${display}` : display;
  return {
    summary: `${headline} per application · ${goal} the $0.05 goal`,
    detail: `${sample}. Ongoing AI help averaged ${average(total - setup - duplicates)} per application, excluding ${dollars(setup / 1_000_000)} for setup and ${dollars(duplicates / 1_000_000)} for duplicate checks.`,
  };
}
