import type { FeedItem } from "./feed-cards";

// Where one application stands, in one plain sentence (NS-318 slice 2a, live progress): the
// activity feed gathers a job's lines for the day into one card headed by this sentence, and its
// steps go behind a tap. Plain code over the feed's own event types; the line text is never parsed.

export type Stage =
  | "found"
  | "strong_fit"
  | "preparing"
  | "waiting"
  | "sending"
  | "applied"
  | "you_applied"
  | "needs_you"
  | "interviewing"
  | "offer"
  | "closed"
  | "posting_closed";

// An application's status move (`application.<status>`) as a stage. `confirmed` says nothing: it
// follows a submission by Northstar or by Paul himself, and only that earlier line knows which.
const STATUS_STAGES: Record<string, Stage> = {
  discovered: "found",
  scored: "found",
  queued: "preparing",
  package_ready: "preparing",
  awaiting_approval: "waiting",
  submitting: "sending",
  needs_human: "needs_you",
  submitted: "applied",
  in_process: "interviewing",
  offer: "offer",
  rejected: "closed",
  withdrawn: "closed",
  ghosted: "closed",
};

// Other events that say where an application stands. Anything not listed (an approval decided, a
// mail line) says nothing about the stage, so an older line decides it.
const EVENT_STAGES: Record<string, Stage> = {
  "job.ingested": "found",
  "job.merged": "found",
  "job.scored": "found",
  "job.fresh_alert": "strong_fit",
  "job.closed": "posting_closed",
  "job.reopened": "found",
  "resume.tailored": "preparing",
  "job.form_read": "preparing",
  "package.needs_human": "needs_you",
  "approval.requested": "waiting",
  "apply_submission.claimed": "sending",
  "apply_submission.submitted": "applied",
  "apply_submission.needs_human": "needs_you",
};

// One item's stage, or null when it says nothing about one.
export function stageOfItem(item: Pick<FeedItem, "type" | "actor">): Stage | null {
  if (item.type.startsWith("application.")) {
    const status = item.type.slice("application.".length);
    const stage = Object.hasOwn(STATUS_STAGES, status) ? STATUS_STAGES[status] : undefined;
    if (stage === undefined) return null;
    // Paul's own "I submitted it" is a move to submitted by him.
    return stage === "applied" && item.actor === "user" ? "you_applied" : stage;
  }
  return Object.hasOwn(EVENT_STAGES, item.type) ? (EVENT_STAGES[item.type] ?? null) : null;
}

// The newest stage among a job's items, read newest first by time so the order given doesn't
// matter; null when none of them says.
export function stageOf(items: Pick<FeedItem, "type" | "actor" | "occurredAt">[]): Stage | null {
  const newestFirst = [...items].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  for (const item of newestFirst) {
    const stage = stageOfItem(item);
    if (stage !== null) return stage;
  }
  return null;
}

// The card's sentence for a job ("Backend Engineer at Globex"), by its stage.
const STAGE_WORDS: Record<Stage, (job: string) => string> = {
  found: (job) => `Northstar found ${job}`,
  strong_fit: (job) => `Northstar found ${job}, a strong fit for you`,
  preparing: (job) => `Northstar is getting your application to ${job} ready`,
  waiting: (job) => `Your application to ${job} is waiting for your OK`,
  sending: (job) => `Northstar is sending your application to ${job}`,
  applied: (job) => `Northstar applied to ${job}`,
  you_applied: (job) => `You applied to ${job}`,
  needs_you: (job) => `Your application to ${job} needs you`,
  interviewing: (job) => `You're interviewing for ${job}`,
  offer: (job) => `You have an offer for ${job}`,
  closed: (job) => `Your application to ${job} is closed`,
  // A job's posting closed, whether or not there was an application (NS-173's two closed checks).
  posting_closed: (job) => `The posting for ${job} has closed`,
};

// A job card's title: where it stands, else (no stage among its lines) its newest line with the
// job's name after it.
export function jobCardTitle(items: FeedItem[]): string {
  const subject = items.find((i) => i.subject)?.subject ?? "this job";
  const stage = stageOf(items);
  if (stage !== null) return STAGE_WORDS[stage](subject);
  const newest = [...items].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  return newest ? `${newest.line} (${subject})` : subject;
}

// Lines about Paul's own settings: one card a day ("You changed 3 settings"), the lines behind a
// tap. Pausing a part (a safety switch) stays its own line: it changes what Northstar does.
export const SETTINGS_TYPES = new Set([
  "features.setting_changed",
  "preferences.changed",
  "profile.setting_set",
  "profile.contact_set",
  "profile.address_set",
  "profile.footprint_set",
  "profile.plain_email_set",
  "profile.cover_letter_set",
  "profile.cover_letter_removed",
  "alerts.settings_changed",
  "consent.policy_set",
  "source.watched",
  "source.unwatched",
  "source.retried",
]);

// Lines that always stand on their own, even about a job (review, NS-318 slice 2a): a decision on
// something that goes out under Paul's name (an approval, an undo, a withdrawal, an auto-approval
// rule), a push that never reached him, a paused part and a stuck item. Never inside a card's sum.
export const STANDS_ALONE = new Set([
  "approval.decided",
  "approval.undone",
  "approval.withdrawn",
  "approval.policies_set",
  "push.not_delivered",
  "kill_switch.set",
  "dead_letter.recorded",
]);

// What a day's settings card says: a sum that is true of every line in it.
export function foldTitle(items: FeedItem[]): string {
  const n = items.length;
  return n === 1 ? "You changed a setting" : `You changed ${n} settings`;
}
