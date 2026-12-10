import { z } from "zod";
import { keyWords, rateText } from "./metrics";

// "Your results" on Activity (NS-414): what Northstar did for Paul this week, a plainly labelled
// estimate of the time it saved, who wrote back by job site and by resume, and one next step.
// From the API's GET /pipeline/results: counts, rates and codes only, never a job or company.

const Rate = z.object({
  k: z.number(),
  n: z.number(),
  enough: z.boolean(),
  rate: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
});
const Group = z.object({ key: z.string(), replies: Rate, interviews: Rate });

export const ResultsBody = z.object({
  week: z.object({
    since: z.string(),
    sent: z.number(),
    byNorthstar: z.number(),
    auto: z.number(),
  }),
  saved: z.object({ applications: z.number(), minutes: z.number(), perApplication: z.number() }),
  bySource: z.array(Group),
  byVariant: z.array(Group),
});
export type ResultsView = z.infer<typeof ResultsBody>;

export const RESULTS_TITLE = "Your results";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// This week in one or two sentences: how many went out, how many Northstar sent, how many went
// by Paul's own rule with no click.
export function weekLines(r: ResultsView): string[] {
  const { sent, byNorthstar, auto } = r.week;
  if (sent === 0) return ["Nothing went out yet this week."];
  const lines = [
    `${plural(sent, "application", "applications")} went out this week, since Monday.`,
  ];
  if (byNorthstar > 0) {
    const byRule =
      auto === 0
        ? ""
        : auto === byNorthstar
          ? ", all by your own rule"
          : `, ${auto} by your own rule`;
    lines.push(
      byNorthstar === sent
        ? `Northstar sent ${sent === 1 ? "it" : "all of them"}${byRule}.`
        : `Northstar sent ${byNorthstar} of them${byRule}.`,
    );
  }
  return lines;
}

// About how long the work would have taken by hand: whole minutes under an hour, else whole hours.
function timeWords(minutes: number): string {
  if (minutes < 60) return plural(minutes, "minute", "minutes");
  return plural(Math.round(minutes / 60), "hour", "hours");
}

// The time saved, always said as an estimate with the figure behind it. Nothing before Northstar
// has sent an application.
export function savedLine(r: ResultsView): string | null {
  if (r.saved.applications === 0) return null;
  return `About ${timeWords(r.saved.minutes)} saved so far. This is an estimate: ${r.saved.perApplication} minutes for each application Northstar sent.`;
}

// Which resume went out, in words.
const VARIANT_WORDS: Record<string, string> = {
  tailored: "Resume made for the job",
  reworded: "Resume reworded by Claude and checked",
  edited: "Answers you edited before you approved",
};
export const variantWords = (key: string): string | null => VARIANT_WORDS[key] ?? null;

export type ResultRow = { label: string; replies: string; interviews: string };

// One row per job site or resume: who wrote back and who asked for an interview, each with its
// count and, from MIN_SAMPLE on, its percentage and range (DX-003). An unknown resume code is left
// out, never shown raw.
export function resultRows(
  groups: ResultsView["bySource"],
  kind: "source" | "variant",
): ResultRow[] {
  return groups.flatMap((g) => {
    const label = kind === "source" ? keyWords(g.key) : variantWords(g.key);
    if (label === null) return [];
    return [
      {
        label,
        replies: `Heard back: ${rateText(g.replies)}`,
        interviews: `Asked to interview: ${rateText(g.interviews)}`,
      },
    ];
  });
}

export type ResultsNext = { label: string; href: string };

// The one next step the results point to: start applying, look at the queue when nothing went out
// this week, let Northstar send strong matches when no rule does yet, else see every number.
// `ruleOn` is null when "Send applications for me" couldn't be read: then it isn't suggested.
export function resultsNext(r: ResultsView, ruleOn: boolean | null): ResultsNext {
  if (r.bySource.length === 0) return { label: "Find jobs to apply to", href: "/jobs" };
  if (r.week.sent === 0) return { label: "See what's in your queue", href: "/pipeline?view=queue" };
  if (ruleOn === false) {
    return { label: "Let Northstar send strong matches for you", href: "/settings/send-for-me" };
  }
  return { label: "See all your numbers", href: "/pipeline/metrics" };
}
