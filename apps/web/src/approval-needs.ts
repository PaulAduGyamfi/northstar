import { batchItems, type QueueItem } from "./approvals";

// Why each card in To approve needs Paul (NS-419), in words, with a risk level and a group. The
// reasons are the API's codes (`approvalNeeds`, apps/api/src/approval-needs.ts), worked out by
// plain code from stored facts; this file only words, ranks and groups them. An unknown code is
// left out, never shown raw.

export type Risk = "low" | "medium" | "high";

type Need = { words: (newAnswers: number) => string; risk: Risk; group: GroupKey };

export type GroupKey = "account" | "check" | "words" | "site" | "everyday";

const NEEDS: Record<string, Need> = {
  account: {
    words: () => "It makes or signs in to an account on this site",
    risk: "high",
    group: "account",
  },
  signs_statement: {
    words: () => "It signs the company's statement with your name",
    risk: "high",
    group: "account",
  },
  may_have_applied: {
    words: () => "You may have applied to this job yourself",
    risk: "high",
    group: "check",
  },
  letter_changed: {
    words: () => "Your cover letter changed since this was made",
    risk: "high",
    group: "check",
  },
  rule_saved_answer: {
    words: () => "An answer Northstar saved by itself, which no one has read",
    risk: "medium",
    group: "words",
  },
  drafted_letter: { words: () => "A cover letter Northstar wrote", risk: "medium", group: "words" },
  // NS-422: no rule ever sends a resume Claude reworded, so Paul looks at each one.
  reworded_resume: {
    words: () => "Claude reworded your resume",
    risk: "medium",
    group: "words",
  },
  facts_unknown: {
    words: () => "Northstar couldn't check what's new in it",
    risk: "medium",
    group: "check",
  },
  new_site: {
    words: () => "The company's own job site",
    risk: "medium",
    group: "site",
  },
  // A form Northstar has never sent can hold a question it reads wrong (NS-432): never low risk,
  // so a group approve never takes one.
  new_form: {
    words: () => "A form Northstar hasn't sent before",
    risk: "medium",
    group: "check",
  },
  new_answers: {
    words: (n) => (n === 1 ? "1 written answer to check" : `${n} written answers to check`),
    risk: "low",
    group: "words",
  },
  your_letter: { words: () => "It sends your cover letter", risk: "low", group: "everyday" },
  extra_files: { words: () => "It sends files you added", risk: "low", group: "everyday" },
  edited: { words: () => "You edited it", risk: "low", group: "everyday" },
  drafted_answer: { words: () => "An answer to save for later forms", risk: "low", group: "words" },
  reply: { words: () => "A reply for your Gmail drafts", risk: "low", group: "everyday" },
  prep_plan: { words: () => "Prep time for your calendar", risk: "low", group: "everyday" },
  check_it: { words: () => "A quick look before it goes", risk: "low", group: "everyday" },
};

const RISK_ORDER: readonly Risk[] = ["high", "medium", "low"];

// The codes this page knows, in the API's order (riskiest first).
const known = (item: QueueItem): string[] =>
  (item.needs ?? []).filter((code) => Object.hasOwn(NEEDS, code));

// "Why this needs you": the card's reasons in words, joined into one line; null with none known.
export function needLine(item: QueueItem): string | null {
  const words = known(item).map((code) => NEEDS[code]?.words(item.newAnswers ?? 0) ?? "");
  if (words.length === 0) return null;
  return `Why this needs you: ${words.join(". ")}.`;
}

// The card's risk: its riskiest known reason; low when it has none.
export function riskOf(item: QueueItem): Risk {
  const risks = known(item).map((code) => NEEDS[code]?.risk ?? "low");
  return RISK_ORDER.find((r) => risks.includes(r)) ?? "low";
}

export const RISK_WORDS: Record<Risk, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

// The groups, riskiest first, each with its title.
export const GROUPS: readonly { key: GroupKey; title: string }[] = [
  { key: "account", title: "Account steps" },
  { key: "check", title: "Check these first" },
  { key: "words", title: "Words Northstar wrote" },
  { key: "site", title: "New sites and forms" },
  { key: "everyday", title: "Everyday items" },
];

// A card's group: the group of its main (first known) reason.
export function groupOf(item: QueueItem): GroupKey {
  const first = known(item)[0];
  return first === undefined ? "everyday" : (NEEDS[first]?.group ?? "everyday");
}

// Urgency (NS-421, Paul's "Sure" of 2026-12-10). The API says which cards are urgent from stored
// times only; this file orders and words them. It never changes what may be approved.
const URGENCY_RANK = ["interview_soon", "company_wrote", "fresh_posting"] as const;
type UrgencyReason = (typeof URGENCY_RANK)[number];

// The card's urgency, or null for none or a code this page doesn't know.
function urgencyOf(
  item: QueueItem,
): { reason: UrgencyReason; at: number; fit: number | null } | null {
  const u = item.urgency;
  if (!u) return null;
  const rank = URGENCY_RANK.indexOf(u.reason as UrgencyReason);
  const at = Date.parse(u.at);
  if (rank < 0 || Number.isNaN(at)) return null;
  return { reason: u.reason as UrgencyReason, at, fit: u.fit };
}

// The order inside a group:
// 1. prep plans for an interview soon, the soonest first;
// 2. replies to an email the company sent today, the newest email first;
// 3. applications for a posting under a day old, the freshest posting first, then the better fit;
// 4. everything else, newest request first, as before.
// Ties fall back to the newest request, then the id, so the order never depends on the input's.
export function urgencyOrder(a: QueueItem, b: QueueItem): number {
  const ua = urgencyOf(a);
  const ub = urgencyOf(b);
  const ra = ua ? URGENCY_RANK.indexOf(ua.reason) : URGENCY_RANK.length;
  const rb = ub ? URGENCY_RANK.indexOf(ub.reason) : URGENCY_RANK.length;
  if (ra !== rb) return ra - rb;
  if (ua && ub) {
    if (ua.reason === "interview_soon" && ua.at !== ub.at) return ua.at - ub.at;
    if (ua.reason !== "interview_soon" && ua.at !== ub.at) return ub.at - ua.at;
    if (ua.reason === "fresh_posting" && ua.fit !== ub.fit) return (ub.fit ?? -1) - (ua.fit ?? -1);
  }
  const byRequest = b.requestedAt.localeCompare(a.requestedAt);
  return byRequest !== 0 ? byRequest : a.requestId.localeCompare(b.requestId);
}

// The list the one-by-one card picks from (NS-421): urgent cards first, most urgent first, then
// the rest in the order they came, so with nothing urgent the card is the same as before.
export function urgentFirst(items: readonly QueueItem[]): QueueItem[] {
  const urgent = items.filter((i) => urgencyOf(i) !== null).sort(urgencyOrder);
  return [...urgent, ...items.filter((i) => urgencyOf(i) === null)];
}

const HOUR_MS = 60 * 60 * 1000;

function hoursWords(n: number): string {
  return n === 1 ? "1 hour" : `${n} hours`;
}

// The urgent card's chip, in words ("Interview in 5 hours", "Company wrote 2 hours ago", "Posted
// 3 hours ago"), from the browser's clock; null for a card that isn't urgent.
export function urgencyChip(item: QueueItem, nowMs: number): string | null {
  const u = urgencyOf(item);
  if (!u) return null;
  if (u.reason === "interview_soon") {
    const ahead = Math.floor((u.at - nowMs) / HOUR_MS);
    if (ahead < 1) return "Interview within the hour";
    return ahead < 24 ? `Interview in ${hoursWords(ahead)}` : "Interview within 2 days";
  }
  const ago = Math.max(0, Math.floor((nowMs - u.at) / HOUR_MS));
  const start = u.reason === "company_wrote" ? "Company wrote" : "Posted";
  return ago < 1 ? `${start} within the hour` : `${start} ${hoursWords(ago)} ago`;
}

// The waiting rows by group, riskiest group first, the most urgent first in each (NS-421). Empty
// groups are left out.
export function groupRows(
  items: readonly QueueItem[],
): { key: GroupKey; title: string; items: QueueItem[] }[] {
  return GROUPS.map((g) => ({
    ...g,
    items: items.filter((i) => groupOf(i) === g.key).sort(urgencyOrder),
  })).filter((g) => g.items.length > 0);
}

// What "Approve all in this group" may approve: only what "Decide several at once" takes
// (`batchItems`), never a career site's application (`approve_alone_site`), and only a low-risk
// card, so nothing medium or high goes out unopened. The rest are approved on their own card. The
// button sends `batch: true`, so the server runs every approve-alone check even for one card.
export function groupBatch(items: readonly QueueItem[]): {
  approvable: QueueItem[];
  alone: QueueItem[];
} {
  const allowed = new Set(
    batchItems(items)
      .filter((i) => !i.site && i.coverLetter !== "changed" && riskOf(i) === "low")
      .map((i) => i.requestId),
  );
  return {
    approvable: items.filter((i) => allowed.has(i.requestId)),
    alone: items.filter((i) => !allowed.has(i.requestId)),
  };
}

export const ALONE_WORDS = "Approve on its own card";

export function groupApproveLabel(n: number): string {
  return `Approve all in this group (${n})`;
}
