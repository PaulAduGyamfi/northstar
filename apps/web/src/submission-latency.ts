import { z } from "zod";
import { SITES } from "./plain-words";

// "How long sending takes" on the metrics page (NS-547, OBV-004): the API's
// `GET /pipeline/latency` and the plain words it is shown in. Times come from Northstar's own
// record of each send, start to finish. A group with too few sends says "too few yet", never a
// time, and an unknown code is left out, never shown raw.

const count = z.number().int().min(0);
const seconds = z.number().min(0);
const Stat = z.object({
  n: count,
  enough: z.boolean(),
  p50Seconds: seconds.nullable(),
  p90Seconds: seconds.nullable(),
});
export type LatencyStat = z.infer<typeof Stat>;
// Codes are read as text: an unknown one is left out by the words below, never a failed page.
const Outcomes = z.object({ submitted: Stat, stopped: Stat });

export const LatencyBody = z.object({
  windowDays: count,
  minSample: count,
  skipped: count,
  tiers: z.array(z.object({ tier: z.string(), noPath: z.boolean(), outcomes: Outcomes })),
  sites: z.array(z.object({ ats: z.string(), tier: z.string(), outcomes: Outcomes })),
});
export type LatencyBody = z.infer<typeof LatencyBody>;

export const LATENCY_HEADING = "How long sending takes";

// Each way Northstar sends, in words. A tier not named here is left out.
export const TIER_WORDS: Readonly<Record<string, string>> = {
  api: "Sent straight to the job site",
  compiled: "Job sites Northstar knows well",
  fallback: "Other career sites",
};

export const NO_PATH = "Northstar doesn't send this way yet.";

// A time in words: never seconds or a clock, rounded the way a person would say it.
export function durationWords(s: number): string {
  if (s < 60) return "under a minute";
  const minutes = Math.round(s / 60);
  if (minutes < 60) return minutes === 1 ? "about 1 minute" : `about ${minutes} minutes`;
  const hours = Math.round(minutes / 6) / 10;
  return hours === 1 ? "about 1 hour" : `about ${hours} hours`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// One line for the sends that went out.
export function sentLine(s: LatencyStat): string {
  if (s.n === 0) return "None sent yet.";
  const sent = `${s.n} sent`;
  if (!s.enough || s.p50Seconds === null || s.p90Seconds === null) {
    return `${sent}, too few yet to say how long it usually takes.`;
  }
  return `Usually ${durationWords(s.p50Seconds)}. Nine in ten took ${durationWords(s.p90Seconds)} or less. (${sent})`;
}

// One line for the sends that stopped and came to Paul, or nothing when none did.
export function stoppedLine(s: LatencyStat): string | null {
  if (s.n === 0) return null;
  const stopped = `${plural(s.n, "send", "sends")} stopped and came to you`;
  if (!s.enough || s.p50Seconds === null) return `${stopped}.`;
  return `${stopped}, usually after ${durationWords(s.p50Seconds)}.`;
}

export type LatencyRow = { key: string; name: string; lines: string[] };

// The ways to send, in the API's order, each in words; an unknown tier is left out.
export function tierRows(body: LatencyBody): LatencyRow[] {
  return body.tiers.flatMap((t) => {
    const name = Object.hasOwn(TIER_WORDS, t.tier) ? TIER_WORDS[t.tier] : undefined;
    if (name === undefined) return [];
    if (t.noPath) return [{ key: t.tier, name, lines: [NO_PATH] }];
    const stopped = stoppedLine(t.outcomes.stopped);
    return [
      { key: t.tier, name, lines: [sentLine(t.outcomes.submitted), ...(stopped ? [stopped] : [])] },
    ];
  });
}

// Each job site Northstar knows well, by name; other career sites stay one row above, so a
// company's own site is never named here.
export function siteRows(body: LatencyBody): LatencyRow[] {
  return body.sites.flatMap((s) => {
    if (s.tier !== "compiled" || !Object.hasOwn(SITES, s.ats)) return [];
    const name = SITES[s.ats];
    if (name === undefined) return [];
    const stopped = stoppedLine(s.outcomes.stopped);
    return [
      { key: s.ats, name, lines: [sentLine(s.outcomes.submitted), ...(stopped ? [stopped] : [])] },
    ];
  });
}

export function windowLine(body: LatencyBody): string {
  return `From start to finish, over the last ${body.windowDays} days.`;
}

// Sends whose times didn't add up are left out, and said so, never hidden.
export function skippedLine(body: LatencyBody): string | null {
  if (body.skipped === 0) return null;
  return `${plural(body.skipped, "send", "sends")} had times that didn't add up, so ${body.skipped === 1 ? "it is" : "they are"} left out.`;
}
