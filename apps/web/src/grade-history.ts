import { z } from "zod";
import { calendarDay } from "./day-words";

// The Profile grade's history (NS-556, GRD-004): the API's `GET /profile/grade/history` and the
// chart's plain geometry and words. One series (the score), on a fixed 0–100 axis, by time.

export const HistoryBody = z.object({
  history: z.array(
    z.object({
      at: z.string().datetime(),
      score: z.number().int().min(0).max(100),
      letter: z.enum(["A", "B", "C", "D", "F"]),
    }),
  ),
});
export type HistoryPoint = z.infer<typeof HistoryBody>["history"][number];

// The chart's drawing box (SVG units) and the plot inside it: room on the left for the axis
// labels, at the bottom for the first and last day.
export const CHART = { width: 320, height: 160, left: 30, right: 10, top: 10, bottom: 24 };
const PLOT_W = CHART.width - CHART.left - CHART.right;
const PLOT_H = CHART.height - CHART.top - CHART.bottom;

// The score's gridlines: the axis is always 0–100, so a small change never looks like a big one.
export const GRID = [0, 50, 100] as const;

export const yOf = (score: number) => CHART.top + PLOT_H * (1 - score / 100);

export type ChartPoint = HistoryPoint & { x: number; y: number; day: string };

// Each snapshot placed by its time (a gap between checks shows as a gap), its score on the axis.
// With every snapshot at one time, they sit in the middle.
export function chartPoints(history: readonly HistoryPoint[]): ChartPoint[] {
  const times = history.map((h) => Date.parse(h.at));
  const first = Math.min(...times);
  const span = Math.max(...times) - first;
  return history.map((h, i) => ({
    ...h,
    x: CHART.left + (span > 0 ? (PLOT_W * ((times[i] ?? first) - first)) / span : PLOT_W / 2),
    y: yOf(h.score),
    day: calendarDay(h.at),
  }));
}

// The line through the points, as an SVG path.
export const linePath = (points: readonly ChartPoint[]) =>
  points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

// A grade in words, as the page's headline says it: "72 out of 100, a C".
export function gradeWords(p: Pick<HistoryPoint, "score" | "letter">): string {
  return `${p.score} out of 100, ${p.letter === "A" || p.letter === "F" ? "an" : "a"} ${p.letter}`;
}

// One point in words, for its hover title: "Dec 18, 2026: 72 out of 100, a C".
export function pointWords(p: HistoryPoint): string {
  return `${calendarDay(p.at)}: ${gradeWords(p)}`;
}

// What the history says before there is a line to draw.
export function historyNote(history: readonly HistoryPoint[]): string | null {
  if (history.length === 0) return "Your grade's history starts with your next check.";
  if (history.length === 1) return "Check again later to see how your grade changes.";
  return null;
}

// The change from the first point to the last, in words.
export function changeLine(history: readonly HistoryPoint[]): string | null {
  const first = history[0];
  const last = history.at(-1);
  if (!first || !last || history.length < 2) return null;
  const diff = last.score - first.score;
  const since = calendarDay(first.at);
  if (diff === 0) return `Your grade is the same as on ${since}.`;
  return `Your grade is ${Math.abs(diff)} ${Math.abs(diff) === 1 ? "point" : "points"} ${diff > 0 ? "higher" : "lower"} than on ${since}.`;
}
