import { z } from "zod";
import { keyWords, NOT_MEASURED, rateText } from "./metrics";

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
    // `auto` counts every rule's sends, the built-in one's too (NS-425): never "your own rule".
    const byRule =
      auto === 0
        ? ""
        : auto === byNorthstar
          ? ", all with no click from you"
          : `, ${auto} with no click from you`;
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

// Whether replies are measured (NS-425): Northstar learns who wrote back only from Gmail, so
// without it every reply reads 0. Connected, emails that may change an application wait in the
// Inbox until Paul decides them, and aren't counted yet.
export type RepliesState =
  | { kind: "measured" }
  | { kind: "not_connected" }
  | { kind: "to_check"; count: number };

// From GET /setup's Gmail facts and the count of open status proposals. A fact it couldn't read
// shows the numbers as before; it never claims Gmail is off without knowing.
export function repliesState(
  gmail: { connected: boolean; working: boolean } | null,
  toCheck: number | null,
): RepliesState {
  if (gmail !== null && (!gmail.connected || !gmail.working)) return { kind: "not_connected" };
  if (toCheck !== null && toCheck > 0) return { kind: "to_check", count: toCheck };
  return { kind: "measured" };
}

export { NOT_MEASURED };

// One line about replies under the results, with where to go, or none while they're measured.
export function repliesNote(
  state: RepliesState,
): { line: string; href: string; label: string } | null {
  if (state.kind === "not_connected") {
    return {
      line: "Northstar learns who wrote back from your email. Some replies may be missing until Gmail is connected.",
      href: "/settings/google",
      label: "Connect Gmail and Calendar",
    };
  }
  if (state.kind === "to_check") {
    return {
      line: `${plural(state.count, "email", "emails")} to check in the Inbox. They may be replies not counted yet.`,
      href: "/inbox",
      label: "Check them in the Inbox",
    };
  }
  return null;
}

// One row per job site or resume: who wrote back and who asked for an interview, each with its
// count and, from MIN_SAMPLE on, its percentage and range (DX-003). An unknown resume code is left
// out, never shown raw.
// Without Gmail (NS-425) a count of 0 reads "connect Gmail to see this". A count above 0 is real
// (moved before a sign-in broke, or by `funnel inbox` run by hand), so it still shows.
export function resultRows(
  groups: ResultsView["bySource"],
  kind: "source" | "variant",
  replies: RepliesState = { kind: "measured" },
): ResultRow[] {
  const off = replies.kind === "not_connected";
  return groups.flatMap((g) => {
    const label = kind === "source" ? keyWords(g.key) : variantWords(g.key);
    if (label === null) return [];
    return [
      {
        label,
        replies: `Heard back: ${off && g.replies.k === 0 ? NOT_MEASURED : rateText(g.replies)}`,
        interviews: `Asked to interview: ${
          off && g.interviews.k === 0 ? NOT_MEASURED : rateText(g.interviews)
        }`,
      },
    ];
  });
}

// "Your results" shows only once an application went out (NS-425): before that it is rows of
// nothing, and Up next already says what to do.
export const showResults = (r: ResultsView): boolean => r.bySource.length > 0;

// Whether any rule sends applications by itself (NS-425): Paul's own or the built-in one. Unknown
// when one couldn't be read and the other isn't on.
export function anyRuleOn(own: boolean | null, builtIn: boolean | null): boolean | null {
  if (own === true || builtIn === true) return true;
  if (own === null || builtIn === null) return null;
  return false;
}

export type ResultsNext = { label: string; href: string };

// The one next step the results point to: start applying, look at the queue when nothing went out
// this week, let Northstar send strong matches when no rule does yet, else see every number.
// `ruleOn` is `anyRuleOn` (NS-425): null when it couldn't be read, and then it isn't suggested.
// Since NS-432 what waits for Paul comes first: applications to finish himself, then items in To
// approve. A count that couldn't be read (null) is never treated as waiting.
export function resultsNext(
  r: ResultsView,
  ruleOn: boolean | null,
  waiting: { hands: number | null; approvals: number | null } = { hands: null, approvals: null },
): ResultsNext {
  if (waiting.hands !== null && waiting.hands > 0) {
    return { label: "Finish the applications waiting for you", href: "#needs-your-hands" };
  }
  if (waiting.approvals !== null && waiting.approvals > 0) {
    return { label: "Look at what's waiting in To approve", href: "/approvals" };
  }
  if (r.bySource.length === 0) return { label: "Find jobs to apply to", href: "/jobs" };
  if (r.week.sent === 0) return { label: "See what's in your queue", href: "/pipeline?view=queue" };
  if (ruleOn === false) {
    return { label: "Let Northstar send strong matches for you", href: "/settings/send-for-me" };
  }
  return { label: "See all your numbers", href: "/pipeline/metrics" };
}
