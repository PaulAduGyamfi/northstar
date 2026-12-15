import { applicationLane } from "./activity";
import { blockerSummary, isTemporaryHold, remainingBlocker } from "./auto-submit-blockers";
import { failureReasonWords } from "./dead-letters";
import { type HandoffKind, stopReasonSummary } from "./handoffs";
import { freshMatch, type JobView } from "./jobs";
import { type ApplicationView, STATUS_WORDS } from "./pipeline";
import { progressLine, stepLabel } from "./progress";
import type { Tone } from "./ui";

// Activity (NS-366, issue 746), as plain code: the newest matched jobs, the Sent · In queue ·
// Needs you switch and one row per application. Everything comes from the API's own lists
// (GET /jobs, GET /applications); nothing here makes up a number.

// "New jobs found for you": strong matches, best fit first and newest on a tie, at most `limit`.
// A job with no score yet isn't a match, and one with
// an application isn't new (NS-425): it shows under "Your applications".
export function newestMatches(jobs: readonly JobView[], limit = 5): JobView[] {
  return jobs
    .filter(freshMatch)
    .map((job, at) => ({ job, at }))
    .sort(
      (a, b) =>
        (b.job.fit?.score ?? 0) - (a.job.fit?.score ?? 0) ||
        a.job.ageHours - b.job.ageHours ||
        a.at - b.at,
    )
    .slice(0, limit)
    .map(({ job }) => job);
}

// How long ago a job was posted, for the right of its row ("3 hours ago").
export function postedAgo(hours: number): string {
  if (!Number.isFinite(hours) || hours < 1) return "This hour";
  const whole = Math.floor(hours);
  if (whole < 24) return whole === 1 ? "1 hour ago" : `${whole} hours ago`;
  const days = Math.floor(whole / 24);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

// "Company, place" under a job's title, from whichever is known.
export function companyPlace(company: string | null, place: string | null): string {
  return [company, place].filter((part): part is string => Boolean(part)).join(", ");
}

// The switch's three groups. Closed applications sit only on Applications.
export const SEGMENTS = [
  { key: "sent", label: "Sent" },
  { key: "queue", label: "In queue" },
  { key: "needs", label: "Needs you" },
] as const;
export type SegmentKey = (typeof SEGMENTS)[number]["key"];

// Which group an application is in, from the same lanes Applications uses; null when closed.
export function segmentOf(app: ApplicationView): SegmentKey | null {
  const lane = applicationLane(app);
  if (lane === "attention") return "needs";
  if (lane === "closed") return null;
  return lane;
}

export function segmentCounts(apps: readonly ApplicationView[]): Record<SegmentKey, number> {
  const counts: Record<SegmentKey, number> = { sent: 0, queue: 0, needs: 0 };
  for (const app of apps) {
    const segment = segmentOf(app);
    if (segment) counts[segment] += 1;
  }
  return counts;
}

// One group's applications, the most recently changed first.
export function segmentRows(apps: readonly ApplicationView[], key: SegmentKey): ApplicationView[] {
  return apps
    .filter((app) => segmentOf(app) === key)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

// A row's status pill: Paul's color for its group and the words for where it stands. In the queue
// the step says more than "Getting ready" ("Tailoring your resume"), when the API sent one.
export function rowPill(app: ApplicationView): { tone: Tone; words: string } {
  const segment = segmentOf(app);
  if (segment === null) {
    if (app.status === "withdrawn" && app.skipReason === "captcha") {
      return { tone: "closed", words: "Skipped (CAPTCHA)" };
    }
    return { tone: "closed", words: STATUS_WORDS[app.status] };
  }
  if (segment === "sent") return { tone: "sent", words: STATUS_WORDS[app.status] };
  if (
    app.pickup ||
    (isTemporaryHold(app.blocker) && app.blocker?.reasons.includes("approved_queued"))
  )
    return { tone: "waiting", words: "Waiting for pickup" };
  if (app.status === "awaiting_approval" && app.blocker?.stage === "approved_waiting") {
    return {
      tone: isTemporaryHold(app.blocker) ? "queue" : "needs",
      words: "Approved, waiting",
    };
  }
  if (segment === "needs") {
    const step = app.progress?.step;
    const words =
      app.status === "awaiting_approval"
        ? STATUS_WORDS.awaiting_approval
        : step === "your_hands" || app.status === "needs_human"
          ? STATUS_WORDS.needs_human
          : "Needs you";
    return { tone: "needs", words };
  }
  // Being sent is green, as its Live dot is (Paul, 2026-12-09); the rest of the queue is cyan.
  const sending = app.status === "submitting" || app.progress?.step === "sending";
  return {
    tone: sending ? "sending" : "queue",
    words: stepLabel(app.progress) ?? STATUS_WORDS[app.status],
  };
}

// One specific reason line for rows that failed, need details, or are held from auto-sending
// (null otherwise), so list rows never stay vague ("Needs you" or "Waiting for your OK" alone).
export function rowDetail(app: ApplicationView): string | null {
  if (app.status === "withdrawn" && app.skipReason === "captcha") {
    return "Skipped because the job site asked for a CAPTCHA.";
  }
  if (app.openFailure) {
    const why = failureReasonWords(app.openFailure.reasonCode);
    return `Stopped: ${why}.`;
  }
  if (app.status === "needs_human" && app.stop) {
    return `${stopReasonSummary(app.stop.reason, app.stop.steps)}.`;
  }
  if (app.status === "awaiting_approval" && app.blocker) {
    const detail = remainingBlocker(app.blocker);
    return detail ? blockerSummary(detail) : null;
  }
  if (
    app.progress?.step === "needs_you" ||
    app.progress?.step === "not_started" ||
    app.progress?.step === "not_running"
  ) {
    return progressLine(app.progress);
  }
  return null;
}

// How many rows show at first, and how many more each "Show more" adds.
export const FIRST_ROWS = 5;
export const MORE_ROWS = 10;

// The "Show more (N)" label, or null when every row already shows.
export function showMoreLabel(total: number, shown: number): string | null {
  const left = total - shown;
  return left > 0 ? `Show more (${left})` : null;
}

// The line over "Finish it yourself" (NS-366, after #749; per kind since NS-431): one sentence for
// the kind of stop the cards share, a general one when they differ. Only a person-check is called
// one, and whenever a card may already have gone out it says to check before sending again.
const INTRO: Record<HandoffKind, string> = {
  answers:
    "Northstar needs a few answers from you to finish these. Open each page, fill them in, then say what happened.",
  code: "A code or link sent to your email stopped these. Each card says what to do next.",
  account: "A sign-in or an account on the job site stopped these. Each card says what to do next.",
  person_check:
    "A check only you can pass stopped these. Open the page, finish it yourself, then say what happened.",
  page: "The job site's page changed, or Northstar couldn't read it. Each card says what to do next.",
  maybe_sent:
    "These may have gone out already. Check your email or the job site before you send one again.",
  other: "Northstar couldn't finish these by itself. Each card says what to do next.",
};
export const MIXED_INTRO =
  "Each of these stopped for its own reason. Each card says what to do next.";
export const SOME_MAY_HAVE_GONE =
  "Some of these may have gone out already. Check each card before you send one again.";

export function handsIntro(
  cards: readonly { kind: HandoffKind; checkSubmission?: boolean }[],
): string {
  // Only a card that may have sent counts as "maybe sent", whatever kind of stop it was: a stop
  // of that kind before any press can't have sent the form (`checkSubmission`, handoffCards).
  const kinds = new Set<HandoffKind>(
    cards.map((c) =>
      c.checkSubmission === true ? "maybe_sent" : c.kind === "maybe_sent" ? "other" : c.kind,
    ),
  );
  const [only] = kinds;
  if (kinds.size === 1 && only !== undefined) return INTRO[only];
  return kinds.has("maybe_sent") ? SOME_MAY_HAVE_GONE : MIXED_INTRO;
}

// What the jobs section says while it lists none (NS-425). Before Northstar has Paul's resume, the
// jobs he wants and somewhere to look, it isn't finding anything yet, so it never says it is.
// Unknown setup keeps the plain line.
export const NO_MATCHES_YET =
  "No strong matches yet. Northstar adds them here when a job fits your resume and search.";
export const MATCHES_NEED_SETUP =
  "Northstar starts finding matches once it has your resume, the jobs you want and somewhere to look.";
export function noMatchesLine(
  setup: { resume: boolean; preferences: boolean; companySource: boolean } | null,
): string {
  if (setup === null) return NO_MATCHES_YET;
  return setup.resume && setup.preferences && setup.companySource
    ? NO_MATCHES_YET
    : MATCHES_NEED_SETUP;
}
