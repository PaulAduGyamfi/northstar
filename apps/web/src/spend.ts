import { z } from "zod";

// Model spend on Health (NS-219, RES-009, ADR-0021): the API's spend against the caps and the
// route priorities held back now, in plain words. Which routes each priority covers mirrors the
// routes' own `priority` (low: mail-classify; fresh: job-extract, job-match,
// verification-extract; normal: the rest).

export const SpendBody = z.object({
  todayUsd: z.number(),
  monthUsd: z.number(),
  dailyCapUsd: z.number().nullable(),
  monthlyCapUsd: z.number().nullable(),
  paused: z.array(
    z.object({
      priority: z.enum(["low", "normal", "fresh"]),
      cap: z.enum(["daily", "monthly"]),
    }),
  ),
});
export type Spend = z.infer<typeof SpendBody>;

const WORK = {
  low: "Sorting job mail",
  normal: "Drafting and other AI help",
  fresh: "Reading new postings, matching jobs and verification emails",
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

// Usage lines, one line per paused priority, and a one-line summary.
export function spendView(s: Spend): { usage: string[]; paused: string[]; summary: string } {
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
  return {
    usage: [
      usageLine("Today", s.todayUsd, s.dailyCapUsd, "daily"),
      usageLine("This month", s.monthUsd, s.monthlyCapUsd, "monthly"),
    ],
    paused,
    summary:
      paused.length === 0
        ? "Nothing is paused."
        : "Some AI help is paused because it reached your spending limit.",
  };
}
