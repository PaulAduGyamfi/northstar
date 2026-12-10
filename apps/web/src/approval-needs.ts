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
  new_form: { words: () => "A form Northstar hasn't sent before", risk: "low", group: "site" },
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

// The waiting rows by group, riskiest group first, newest first in each. Empty groups are left out.
export function groupRows(
  items: readonly QueueItem[],
): { key: GroupKey; title: string; items: QueueItem[] }[] {
  return GROUPS.map((g) => ({
    ...g,
    items: items
      .filter((i) => groupOf(i) === g.key)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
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
