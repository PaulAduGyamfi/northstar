import type { ApprovalKind } from "@northstar/domain";

// Why a waiting request needs Paul (NS-419): reason codes worked out by plain code from what the
// API already read from storage for the queue (the site, its account step, the letter, files, the
// by-hand offer, a rule-saved answer, an edit) and the request's own stored facts. Codes only: the
// page says them in words, gives a risk level and groups the cards by them. Riskiest first, so the
// first code is the card's main reason. No Gate rule reads them.
export const NEED_CODES = [
  // High: something Paul can't take back by reading the answers.
  "account",
  "signs_statement",
  "may_have_applied",
  "letter_changed",
  // Medium: words or a site to look at first.
  "rule_saved_answer",
  "drafted_letter",
  // A resume Claude reworded (NS-187): Paul approves each one himself (NS-422).
  "reworded_resume",
  // The stored facts couldn't be read, so what's new isn't known: never called low risk.
  "facts_unknown",
  "new_site",
  // A form never sent before (NS-432): medium, never in a low-risk group approve.
  "new_form",
  // Low: a quick look.
  "new_answers",
  "your_letter",
  "extra_files",
  "edited",
  "drafted_answer",
  "reply",
  "prep_plan",
  "check_it",
] as const;
export type NeedCode = (typeof NEED_CODES)[number];

export type NeedInput = {
  kind: ApprovalKind;
  edited: boolean;
  site: { account: "create" | "sign_in" | null; oracle: unknown } | null;
  readAnswersFirst: boolean;
  coverLetter: "current" | "changed" | null;
  coverLetterDrafted: boolean;
  extraFiles: readonly unknown[] | null;
  byHandOffered: boolean;
  // The package sends a resume Claude reworded (NS-422); no rule ever sends one.
  rewordedResume?: boolean;
  // The request's stored facts, or null when it has none or they couldn't be read.
  facts: {
    formSeenBefore: boolean;
    adapter: "known" | "generic";
    newWrittenAnswers: number;
  } | null;
};

export function approvalNeeds(item: NeedInput): NeedCode[] {
  const found = new Set<NeedCode>();
  if (item.kind === "answer") found.add("drafted_answer");
  if (item.kind === "email_reply") found.add("reply");
  if (item.kind === "prep_plan") found.add("prep_plan");
  if (item.kind === "application_package") {
    if (item.site?.account) found.add("account");
    if (item.site?.oracle) found.add("signs_statement");
    if (item.byHandOffered) found.add("may_have_applied");
    if (item.coverLetter === "changed") found.add("letter_changed");
    if (item.readAnswersFirst) found.add("rule_saved_answer");
    if (item.rewordedResume) found.add("reworded_resume");
    if (item.coverLetter === "current") {
      found.add(item.coverLetterDrafted ? "drafted_letter" : "your_letter");
    }
    // A career site: the general filler reads a page Northstar never sent to (ADR-0034).
    if (item.site !== null || item.facts?.adapter === "generic") found.add("new_site");
    else if (item.facts !== null && !item.facts.formSeenBefore) found.add("new_form");
    if ((item.facts?.newWrittenAnswers ?? 0) > 0) found.add("new_answers");
    if ((item.extraFiles ?? []).length > 0) found.add("extra_files");
    if (item.facts === null) found.add("facts_unknown");
  }
  if (item.edited) found.add("edited");
  if (found.size === 0) found.add("check_it");
  return NEED_CODES.filter((code) => found.has(code));
}
