import { z } from "zod";
import type { IconName } from "./icons";
import { JobFit } from "./job-fit";
import { feedSubject } from "./system";

// The approval queue page (NS-139, APR-001…003): the API's answers and the plain decisions made
// from them. The browser talks only to the API; every decision goes through Paul's session.

// The Gate's kinds: a copy of APPROVAL_KINDS in packages/domain/src/approval.ts. The web app
// doesn't depend on the domain package, so the list is repeated here. Add a new Gate kind here in
// the same PR, or the queue refuses to parse (QueueBody) and the page says it can't be read.
const KINDS = [
  "application_package",
  "answer",
  "email_reply",
  "outreach",
  "profile_fix",
  "growth_plan",
  "prep_plan",
  "vault_reveal",
  // NS-525: publishing the Career DNA card, approved only on its own card.
  "career_dna_publish",
] as const;
export type ApprovalKind = (typeof KINDS)[number];

export const KIND_WORDS: Record<ApprovalKind, string> = {
  application_package: "Application",
  answer: "New answer",
  email_reply: "Email reply",
  outreach: "Outreach",
  profile_fix: "Profile fix",
  growth_plan: "Growth plan",
  prep_plan: "Prep plan",
  vault_reveal: "Password reveal",
  career_dna_publish: "Career DNA card",
};

// Each kind's picture on its card and row (NS-340): decoration only, the kind's words say it.
export const KIND_ICONS: Record<ApprovalKind, IconName> = {
  application_package: "send",
  answer: "sparkle",
  email_reply: "inbox",
  outreach: "inbox",
  profile_fix: "user",
  growth_plan: "sparkle",
  prep_plan: "calendar",
  vault_reveal: "gear",
  career_dna_publish: "user",
};

const Item = z.object({
  requestId: z.string(),
  kind: z.enum(KINDS),
  subject: z.string(),
  requestedAt: z.string(),
  // The request replaced one Paul edited (NS-203 slice 3).
  edited: z.boolean(),
  // Who it is for (NS-296 slice 2b): the job posting's words, or null when unknown. Optional, so
  // a page served before the API has them still reads the queue.
  fit: JobFit,
  jobTitle: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
  // An application for any career site (NS-336, ADR-0034 item 5): the site that gets Paul's
  // details and any account step, shown on the card without a click.
  site: z
    .object({
      // The API's own check: a whole hostname, or null when the site can't be shown.
      host: z
        .string()
        .regex(/^[a-z0-9.-]{1,253}$/)
        .nullable(),
      account: z.enum(["create", "sign_in"]).nullable(),
      // An Oracle site's e-signature (NS-391 slice 4c), shown on the card. Optional, so a page
      // served before it still reads.
      oracle: z.object({ signature: z.string().nullable() }).nullable().optional(),
    })
    .nullable()
    .optional(),
  // A routine request (NS-353): gathered into the digest card. Optional, so a page served before
  // the API has it still reads the queue, every item one by one.
  routine: z.boolean().optional(),
  // A package sending an answer a rule banked (NS-365): Approve waits until Paul has shown its
  // answers. Optional, so a page served before the API has it still reads the queue.
  readAnswersFirst: z.boolean().optional(),
  verifiedForBatch: z.literal(true).optional(),
  // A package sending Paul's own cover letter (NS-390): the card says so and shows it on request.
  // Optional, so a page served before the API has it still reads the queue.
  // `current` while it is still his letter, `changed` once he removed or replaced it.
  coverLetter: z.enum(["current", "changed"]).nullable().optional(),
  // The letter is one Northstar drafted (NS-390 slice 3): Approve waits until Paul has shown it.
  // Optional, so a page served before the API has it still reads the queue.
  coverLetterDrafted: z.boolean().optional(),
  // The files Paul added that a package sends, by their form labels (#794 item 11). Optional, so a
  // page served before the API has it still reads the queue.
  extraFiles: z.array(z.string()).nullable().optional(),
  // Its application was once offered "apply on the job site yourself" (#794): the card warns that
  // Paul may have applied already. Optional, so a page served before the API has it still reads.
  byHandOffered: z.literal(true).optional(),
  // Why it needs Paul (NS-419): the API's reason codes, riskiest first, worded by
  // src/approval-needs.ts (an unknown one is left out), and how many written answers are new.
  // Optional, so a page served before the API has them still reads the queue.
  needs: z.array(z.string()).optional(),
  newAnswers: z.number().int().min(0).optional(),
  // Why it is urgent (NS-421): the API's reason code and the stored time behind it, worded and
  // ordered by src/approval-needs.ts (an unknown code counts as not urgent). Optional, so a page
  // served before the API has it still reads the queue.
  urgency: z
    .object({ reason: z.string(), at: z.string(), fit: z.number().nullable() })
    .nullable()
    .optional(),
});
export type QueueItem = z.infer<typeof Item>;

// Said on the card of a package sending an answer a rule banked (NS-365, ADR-0043 as amended).
export const READ_ANSWERS_FIRST =
  "Northstar saved one of these answers by a rule. Show the answers and read them for this job before you approve.";

// Storage by a rule is not proof that a person checked the answer's meaning.
export function bankReviewState(item: QueueItem, opened: boolean) {
  if (item.kind !== "application_package" || item.readAnswersFirst !== true) return null;
  if (item.verifiedForBatch)
    return {
      badge: "Verified for batch review",
      status: "You checked the reusable answers.",
      detail:
        "To approve this one here, show the answers. For a batch, use Decide several at once.",
    };
  return {
    badge: "Saved by a rule",
    status: opened ? "Answers opened" : "Needs your review",
    detail: opened
      ? "Check the answers for this job, then approve this application on its own."
      : READ_ANSWERS_FIRST,
  };
}

// Said on an answer's card until its text was shown (#794 audit M1): the API approves an answer
// only once it served the text.
export const READ_ANSWER_FIRST = "Show the answer and read it before you approve it.";

// Said on the card of a package whose application was once offered "apply on the job site
// yourself" (#794): sending it again could send the application twice.
export const MAY_HAVE_APPLIED =
  "You may have applied to this job yourself. Check before you approve it, so it isn't sent twice.";

// Whether the card's Approve may be used: always, except for a package sending an answer a rule
// banked, until Paul has shown its answers on this card.
// A rule-saved answer requires individual review unless every such field has a current lock.
// Nor one sending Paul's cover letter, approved only on its own card where the letter is (NS-390).
export function batchItems<T extends QueueItem>(items: readonly T[]): T[] {
  // Nor one sending files Paul added, named only on its own card (#794 item 11).
  // Nor one Paul may have applied to himself, warned of only on its own card (#794).
  // Nor an answer, whose text the list doesn't show: it is approved on its own card or the Quick
  // items card, once shown (#794 audit M1).
  // Nor a Career DNA card, approved only on its own card after its preview (NS-525, ADR-0081).
  return items.filter(
    (i) =>
      i.kind !== "answer" &&
      i.kind !== "career_dna_publish" &&
      // Nor an outreach note (NS-538): its address shows only on its own card.
      i.kind !== "outreach" &&
      (i.readAnswersFirst !== true ||
        (i.kind === "application_package" && i.verifiedForBatch && !i.site)) &&
      !i.coverLetter &&
      (i.extraFiles ?? []).length === 0 &&
      i.byHandOffered !== true,
  );
}

// Never for a package whose cover letter Paul has since removed or replaced (NS-390): the API
// refuses it too, so the card offers only "Not this one". A package sending a letter Northstar
// drafted waits until he has shown the letter (NS-390 slice 3).
export function mayApprove(
  item: QueueItem,
  shownIds: ReadonlySet<string>,
  lettersShown: ReadonlySet<string> = new Set(),
): boolean {
  if (item.coverLetter === "changed") return false;
  // An answer waits for "Show the answer" (#794 audit M1), as the API does.
  if (item.kind === "answer" && !shownIds.has(item.requestId)) return false;
  // A Career DNA card waits for "Show the card" (NS-525, ADR-0081 item 2).
  if (item.kind === "career_dna_publish" && !shownIds.has(item.requestId)) return false;
  // An outreach note waits for "Show the note" (NS-538, ADR-0085 item 2): Paul sees who it goes
  // to, and whether that address is a guess, before he approves.
  if (item.kind === "outreach" && !shownIds.has(item.requestId)) return false;
  if (item.coverLetterDrafted === true && !lettersShown.has(item.requestId)) return false;
  return item.readAnswersFirst !== true || shownIds.has(item.requestId);
}
export const QueueBody = z.object({ items: z.array(Item) });

export const Outcome = z.union([
  z.object({
    requestId: z.string(),
    outcome: z.enum(["approved", "rejected"]),
    decisionId: z.string(),
    effectiveAt: z.string(),
  }),
  z.object({
    requestId: z.string(),
    // missing_draft: an email reply with nothing stored behind it is never approved (NS-237).
    // approve_alone: a reply to another domain than the sender's is approved only on its own.
    // missing_answer: an answer with no stored draft is never approved (NS-281 slice 3b).
    // missing_package: an application Paul can't see here is never approved (NS-316).
    outcome: z.enum([
      "not_found",
      "already_decided",
      "missing_draft",
      "approve_alone",
      // approve_alone_card: a Career DNA card is approved only on its own card (NS-525).
      "approve_alone_card",
      "missing_answer",
      "missing_package",
      // approve_alone_site: an application for any career site is approved only on its own card.
      "approve_alone_site",
      // approve_alone_answers: at least one rule-saved answer lacks a current lock.
      "approve_alone_answers",
      // read_answers_first: such a package, alone, whose answers weren't shown first.
      "read_answers_first",
      // letter_changed: its cover letter was removed or replaced since (NS-390), never approved.
      "letter_changed",
      // approve_alone_letter: a package sending a cover letter is approved only on its own card.
      "approve_alone_letter",
      // read_letter_first: a package sending a letter Northstar drafted, whose letter wasn't shown.
      "read_letter_first",
      // approve_alone_files: a package sending files Paul added is approved only on its own card.
      "approve_alone_files",
      // approve_alone_by_hand: one Paul may have applied to himself, only on its own card (#794).
      "approve_alone_by_hand",
      // read_answer_first: an answer whose text wasn't shown yet (#794 audit M1).
      "read_answer_first",
      // read_note_first: an outreach note that wasn't shown yet (NS-538, ADR-0085 item 2).
      "read_note_first",
    ]),
  }),
]);
export type Outcome = z.infer<typeof Outcome>;
export const DecideBody = z.object({ outcomes: z.array(Outcome) });

// One call decides at most this many (the API's MAX_BATCH): "Approve all" sends several.
export const MAX_BATCH = 100;

// Whole seconds until a decision takes effect: the undo window, read from the API's
// `effectiveAt` (the database clock), so the browser's clock only counts it down.
export function secondsLeft(effectiveAt: string, nowMs: number): number {
  const at = Date.parse(effectiveAt);
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

export function undoTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function undoLabel(seconds: number): string {
  return `Undo (${undoTime(seconds)})`;
}

// The undo button for one batch of decisions: what it undoes, and the time left.
export function batchUndoLabel(
  decision: "approved" | "rejected",
  count: number,
  seconds: number,
): string {
  const verb = decision === "approved" ? "approving" : "rejecting";
  return undoLabel(seconds).replace("Undo", `Undo ${verb} ${count}`);
}

// What an undo's refusal means, in words (the API's codes for POST /approvals/undo).
export function undoErrorWords(status: number, code: unknown): string {
  if (status === 401) return "You've been signed out. Sign in again to undo.";
  if (code === "undo_window_closed") return "Too late to undo: the window has closed.";
  if (code === "already_undone") return "That was already undone.";
  if (code === "subject_reopened") return "It can't be undone: it's been asked for again.";
  if (status >= 500) return "That didn't go through. Try undo again.";
  return "That decision can't be undone any more.";
}

// How long an item has waited, in the largest whole unit.
export function waitedFor(requestedAt: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(requestedAt)) / 60_000);
  if (Number.isNaN(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

// One plain sentence for a batch's outcomes.
export function summarizeOutcomes(outcomes: Outcome[]): string {
  const approved = outcomes.filter((o) => o.outcome === "approved").length;
  const rejected = outcomes.filter((o) => o.outcome === "rejected").length;
  const already = outcomes.filter((o) => o.outcome === "already_decided").length;
  const gone = outcomes.filter((o) => o.outcome === "not_found").length;
  const empty = outcomes.filter((o) => o.outcome === "missing_draft").length;
  const alone = outcomes.filter((o) => o.outcome === "approve_alone").length;
  const aloneCard = outcomes.filter((o) => o.outcome === "approve_alone_card").length;
  const noAnswer = outcomes.filter((o) => o.outcome === "missing_answer").length;
  const unseen = outcomes.filter((o) => o.outcome === "missing_package").length;
  const site = outcomes.filter((o) => o.outcome === "approve_alone_site").length;
  const unread = outcomes.filter(
    (o) => o.outcome === "approve_alone_answers" || o.outcome === "read_answers_first",
  ).length;
  const aloneLetter = outcomes.filter((o) => o.outcome === "approve_alone_letter").length;
  const oldLetter = outcomes.filter((o) => o.outcome === "letter_changed").length;
  const unreadLetter = outcomes.filter((o) => o.outcome === "read_letter_first").length;
  const unreadAnswer = outcomes.filter((o) => o.outcome === "read_answer_first").length;
  const unreadNote = outcomes.filter((o) => o.outcome === "read_note_first").length;
  const aloneFiles = outcomes.filter((o) => o.outcome === "approve_alone_files").length;
  const byHand = outcomes.filter((o) => o.outcome === "approve_alone_by_hand").length;
  const parts: string[] = [];
  if (approved > 0) parts.push(`Approved ${approved}.`);
  if (rejected > 0) parts.push(`Turned down ${rejected}.`);
  if (already > 0) parts.push(`${already} ${already === 1 ? "was" : "were"} already decided.`);
  if (gone > 0) parts.push(`${gone} ${gone === 1 ? "is" : "are"} no longer waiting for you.`);
  if (empty > 0) {
    parts.push(
      `${empty} ${empty === 1 ? "reply has" : "replies have"} no draft to show, so ${empty === 1 ? "it wasn't" : "they weren't"} approved.`,
    );
  }
  if (aloneCard > 0) {
    parts.push(
      "Your Career DNA card is approved only on its own card: open it and approve it there.",
    );
  }
  if (alone > 0) {
    parts.push(
      `${alone} ${alone === 1 ? "reply goes" : "replies go"} to another domain than the sender's: show ${alone === 1 ? "it" : "each"} and approve ${alone === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (site > 0) {
    parts.push(
      `${site} ${site === 1 ? "application goes" : "applications go"} to a site's own form: open ${site === 1 ? "it" : "each"} and approve ${site === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (unread > 0) {
    parts.push(
      `${unread} ${unread === 1 ? "application has" : "applications have"} an answer no one has read: open ${unread === 1 ? "it" : "each"}, read the answers and approve ${unread === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (aloneFiles > 0) {
    parts.push(
      `${aloneFiles} ${aloneFiles === 1 ? "application sends" : "applications send"} files you added: open ${aloneFiles === 1 ? "it" : "each"} and approve ${aloneFiles === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (byHand > 0) {
    parts.push(
      `You may have applied to ${byHand === 1 ? "1 job" : `${byHand} jobs`} yourself: open ${byHand === 1 ? "it" : "each"}, check, and approve ${byHand === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (aloneLetter > 0) {
    parts.push(
      `${aloneLetter} ${aloneLetter === 1 ? "application sends" : "applications send"} your cover letter: open ${aloneLetter === 1 ? "it" : "each"} and approve ${aloneLetter === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (unreadLetter > 0) {
    parts.push(
      `${unreadLetter} ${unreadLetter === 1 ? "application sends" : "applications send"} a cover letter Northstar wrote: show ${unreadLetter === 1 ? "it" : "each"}, read it and approve ${unreadLetter === 1 ? "it" : "each"} on its own.`,
    );
  }
  if (oldLetter > 0) {
    parts.push(
      `${oldLetter} ${oldLetter === 1 ? "application sends" : "applications send"} a cover letter you since changed, so ${oldLetter === 1 ? "it wasn't" : "they weren't"} approved.`,
    );
  }
  if (unreadAnswer > 0) {
    parts.push(
      `${unreadAnswer} ${unreadAnswer === 1 ? "answer wasn't" : "answers weren't"} shown yet, so ${unreadAnswer === 1 ? "it wasn't" : "they weren't"} approved. Show ${unreadAnswer === 1 ? "it" : "each"} first.`,
    );
  }
  if (unreadNote > 0) {
    parts.push(
      `${unreadNote} ${unreadNote === 1 ? "note wasn't" : "notes weren't"} shown yet, so ${unreadNote === 1 ? "it wasn't" : "they weren't"} approved. Show ${unreadNote === 1 ? "it" : "each"} first.`,
    );
  }
  if (noAnswer > 0) {
    parts.push(
      `${noAnswer} ${noAnswer === 1 ? "answer has" : "answers have"} no draft to show, so ${noAnswer === 1 ? "it wasn't" : "they weren't"} approved.`,
    );
  }
  if (unseen > 0) {
    parts.push(
      `${unseen} ${unseen === 1 ? "application" : "applications"} can't be shown here yet, so ${unseen === 1 ? "it wasn't" : "they weren't"} approved.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : "Nothing was decided.";
}

// The reply draft behind an "Email reply" item (NS-237, the API's GET /approvals/reply).
export const ReplyBody = z.object({
  to: z.string(),
  replyToOtherDomain: z.boolean(),
  subject: z.string(),
  body: z.string(),
  cites: z.array(z.string()),
  followUps: z.array(z.string()),
});
export type ReplyBody = z.infer<typeof ReplyBody>;

// The mark next to a request Paul edited (NS-203 slice 3), and what its reply view says in place
// of the cites line: the text is his now, so the first draft's cites may no longer back it.
export const EDITED_MARK = "Edited by you";
export const EDITED_LINE = "Edited by you: you changed this reply's text after it was drafted.";

// What Paul reads before he approves a reply, line by line, shown as plain text: who it goes to
// first, with a warning when that is another domain than the sender's own (RPL-002).
export function replyLines(reply: ReplyBody, edited = false): string[] {
  const lines = [`To: ${reply.to}`];
  if (reply.replyToOtherDomain) {
    lines.push("Check the address: the sender asked for replies on another domain than theirs.");
  }
  lines.push(`Subject: ${reply.subject}`, reply.body);
  for (const q of reply.followUps) lines.push(`Question for you: ${q}`);
  if (edited) {
    lines.push(EDITED_LINE);
    return lines;
  }
  const n = reply.cites.length;
  lines.push(
    n === 0
      ? "It uses none of your stories or resume lines."
      : `It uses ${n} of your stories or resume lines.`,
  );
  return lines;
}

// Editing a waiting reply's body before approving it (NS-203 slice 2, APR-002). The API's
// POST /approvals/edit-reply files the edit with the Gate; these decide what the page sends and
// says. The body limit mirrors the reply package schema's (packages/domain, reply-draft.ts), which
// editReplyDraft checks; the endpoint's own 10,000 only bounds the request's size.
export const MAX_REPLY_BODY = 5_000;

// Why an edit can't be sent, or null when it can. Nothing goes out for these: the API would
// refuse them anyway, and an unchanged body would only withdraw and re-file the same content.
export function editProblem(original: string, edited: string): string | null {
  if (edited.trim().length === 0) return "The reply can't be empty.";
  if (edited.length > MAX_REPLY_BODY) {
    return `The reply is too long: at most ${MAX_REPLY_BODY.toLocaleString("en-US")} characters.`;
  }
  if (edited === original) return "Nothing changed, so there's nothing to save.";
  return null;
}

// The edit's answer in plain words. A 409 `not_pending` is usually a second click landing after
// the first one's edit (or a decision) already went through, so it reads as done, not failed.
export function editResultWords(status: number, code: unknown): string {
  if (status === 200) return "Saved. Your edited version is waiting for your approval.";
  if (status === 401) return "You've been signed out. Sign in again to edit.";
  if (code === "not_pending") return "That reply isn't waiting any more, so nothing changed.";
  if (code === "unchanged") return "Nothing changed, so there's nothing to save.";
  if (code === "not_editable") return "Only email replies can be edited.";
  if (code === "not_found") return "That reply is gone. Reload the page.";
  if (code === "invalid_body")
    return "Northstar couldn't accept that text. Check it and try again.";
  if (status >= 500) return "That didn't save. Try again.";
  return "That edit couldn't be saved.";
}

const BatchLock = z.object({
  key: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.uuid().nullable(),
  locked: z.boolean(),
});
export const AnswerLocksBody = z.object({
  items: z.array(
    BatchLock.extend({ question: z.string(), text: z.string(), locked: z.literal(true) }),
  ),
});

// A waiting application package's answers (NS-203 slice 5, the API's GET /approvals/package):
// each filled field's form label, its value and whether Paul may edit it here.
export const PackageBody = z.object({
  answers: z.array(
    z.object({
      fieldName: z.string(),
      label: z.string(),
      value: z.string(),
      editable: z.boolean(),
      lock: BatchLock.optional(),
    }),
  ),
});
export type PackageAnswer = z.infer<typeof PackageBody>["answers"][number];

// The package schema's own limit on one text answer (packages/domain, apply-package.ts).
export const MAX_ANSWER = 10_000;

// What Paul reads before he approves a package, one line per answer, as plain text. A choice
// field says it can't be edited here (its value must be one of the form's own options).
// A choice field's answer, which the Edit view leaves alone.
const NOT_EDITABLE = " (picked from a list, so it can't be changed here)";

export function packageNote(answers: PackageAnswer[], edited: boolean): string | null {
  if (!answers.length) return "This application fills no questions.";
  return edited ? "Edited by you: you changed these answers after they were filled." : null;
}

export function packageLines(answers: PackageAnswer[], edited = false): string[] {
  const note = packageNote(answers, edited);
  // A label that already ends in its own mark ("Relocate?") takes no colon after it.
  const lines = answers.map(
    (a) =>
      `${a.label}${/[?:.!]$/.test(a.label.trim()) ? "" : ":"} ${a.value}${a.editable ? "" : NOT_EDITABLE}`,
  );
  if (note) lines.push(note);
  return lines;
}

// The answers Paul can edit here: text answers only, in the package's order.
export function editableAnswers(answers: PackageAnswer[]): PackageAnswer[] {
  return answers.filter((a) => a.editable);
}

// The answers Paul changed, by field name: only editable ones whose text differs. Maps, so a field
// the employer named like an Object property ("__proto__") stays data.
export function changedAnswers(
  answers: PackageAnswer[],
  drafts: ReadonlyMap<string, string>,
): Map<string, string> {
  const changed = new Map<string, string>();
  for (const a of answers) {
    const draft = drafts.get(a.fieldName);
    if (a.editable && draft !== undefined && draft !== a.value) changed.set(a.fieldName, draft);
  }
  return changed;
}

// Why a package edit can't be sent, or null when it can. Nothing goes out for these.
export function packageEditProblem(changed: ReadonlyMap<string, string>): string | null {
  const values = [...changed.values()];
  if (values.length === 0) return "Nothing changed, so there's nothing to save.";
  if (values.some((v) => v.trim().length === 0)) return "An answer can't be empty.";
  if (values.some((v) => v.length > MAX_ANSWER)) {
    return `An answer is too long: at most ${MAX_ANSWER.toLocaleString("en-US")} characters.`;
  }
  return null;
}

// The edit's request body. Object.fromEntries defines each field as the object's own property,
// so a field named "__proto__" is sent like any other.
export function packageEditBody(requestId: string, changed: ReadonlyMap<string, string>): string {
  return JSON.stringify({ requestId, fields: Object.fromEntries(changed) });
}

// A package edit's answer in plain words, like editResultWords for a reply.
export function packageEditResultWords(status: number, code: unknown): string {
  if (status === 200) {
    return "Saved. Your edited application is waiting for your OK. Every answer counts as new.";
  }
  if (status === 401) return "You've been signed out. Sign in again to edit.";
  if (code === "not_pending") return "That application isn't waiting any more, so nothing changed.";
  if (code === "unchanged") return "Nothing changed, so there's nothing to save.";
  if (code === "not_editable") return "That application can't be edited.";
  if (code === "not_found") return "That application is gone. Reload the page.";
  if (status === 413) return "Those answers are too long to send at once. Save fewer at a time.";
  if (code === "invalid_body" || code === "invalid_input") {
    return "Northstar couldn't accept those answers. Check them and try again.";
  }
  if (status >= 500) return "That didn't save. Try again.";
  return "That edit couldn't be saved.";
}

// The request a notification named (NS-204): `?request=<uuid>` on the Queue, or null for a missing
// or bad value. A push only opens the Queue; Paul approves the request himself, signed in.
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function focusRequestId(param: string | string[] | undefined): string | null {
  return typeof param === "string" && REQUEST_ID.test(param) ? param : null;
}

// What the Queue says about the request a notification opened: it's selected and marked below, or
// it isn't waiting any more (decided, withdrawn or edited meanwhile). Null when none was named.
export function focusLine(
  items: readonly { requestId: string }[],
  id: string | null,
): string | null {
  if (id === null) return null;
  return items.some((i) => i.requestId === id)
    ? "From your notification: it's the one shown below. Choose “Show it” to read it, then approve it or choose “Not this one”."
    : "The request from your notification isn't waiting any more. Nothing was decided from the notification.";
}

// The Queue shows one decision at a time (NS-296 slice 2): the request Paul picked while it still
// waits, else the one a notification opened, else the oldest. Null when nothing waits. Showing a
// request decides nothing: Paul still presses Approve or "Not this one".
export function currentRequest(
  items: readonly QueueItem[],
  chosenId: string | null,
  focusId: string | null,
): QueueItem | null {
  const waiting = (id: string | null) => items.find((i) => i.requestId === id) ?? null;
  return waiting(chosenId) ?? waiting(focusId) ?? items[0] ?? null;
}

// What approving does, said on the card before Paul decides. Only what Northstar actually does next,
// by itself: a reply or prep plan waits for a step Paul runs, and nothing is ever sent for him.
const NOT_YET = "Approving this doesn't send or change anything yet.";
export const APPROVE_MEANS: Record<ApprovalKind, string> = {
  application_package:
    "If you approve, Northstar can send this application for you, or ask you to finish it yourself.",
  answer: "If you approve, Northstar saves this answer and reuses it on later forms.",
  // These wait for a step Paul runs (`funnel drafts`, `funnel prep`): nothing happens by itself.
  email_reply:
    "If you approve, this reply is kept ready for your Gmail drafts. Nothing is sent, and you send it yourself.",
  prep_plan:
    "If you approve, these prep times are kept ready for your Northstar calendar. Nothing is added yet.",
  // NS-548 (Paul, 2026-12-19): an approved note goes to Gmail drafts, as a reply does (NS-538).
  outreach:
    "If you approve, this note is kept ready for your Gmail drafts. Nothing is sent, and you send it yourself.",
  profile_fix: NOT_YET,
  growth_plan: NOT_YET,
  vault_reveal: NOT_YET,
  career_dna_publish:
    "If you approve, you can publish this card at a link you share. You can take it down at any time, but previews chat apps made of the link stay with them.",
};

// The daily digest (NS-353): routine items (an answer, a follow-up email, prep times) go on one card
// Paul approves or turns down together. An item he opened, or a notification named, leaves the
// digest for the one-by-one card, so he reads it there; everything else stays one by one.
export function splitRoutine(
  items: readonly QueueItem[],
  chosenId: string | null,
  focusId: string | null,
): { oneByOne: QueueItem[]; digest: QueueItem[] } {
  const inDigest = (i: QueueItem) =>
    i.routine === true && i.requestId !== chosenId && i.requestId !== focusId;
  return {
    oneByOne: items.filter((i) => !inDigest(i)),
    digest: items.filter(inDigest),
  };
}

// The request the card opens on when the Queue loads: the one it shows first, picked from the same
// one-by-one list (quick items sit on their own card, so the oldest request may not be the card's).
// Null while a notification's request leads: that one waits behind "Show it" (NS-296 slice 3).
export function firstSeen(items: readonly QueueItem[], focusId: string | null): string | null {
  const first = currentRequest(splitRoutine(items, null, focusId).oneByOne, null, focusId);
  return first === null || first.requestId === focusId ? null : first.requestId;
}

export const DIGEST_TITLE = "Quick items";

// Said where Paul gives a reason for turning something down (#574 item 9d): it deletes nothing.
export const DECLINE_MEANS = "Nothing is deleted. Northstar just won't go ahead with it.";
export const DIGEST_MEANS =
  "These are answers to save, follow-up emails and prep times. Nothing here is sent by itself.";

// The digest's own line: how many wait.
export function digestLine(n: number): string {
  return n === 1 ? "1 quick item is waiting." : `${n} quick items are waiting.`;
}

// The digest's buttons (NS-353): the ids they decide (exactly the card's), their words, and whether
// "Approve" is ready. An answer Northstar drafted is banked and reused on later forms, where a
// banked answer counts as reuse for Paul's own send rule, so it is never approved unread: Approve
// waits until Paul has shown every answer on the card (`shown`), and says so on the button itself
// (#574 item 9a): a greyed-out button with a small hint under it read as broken.
export function digestActions(
  items: readonly QueueItem[],
  shown: ReadonlySet<string>,
): {
  ids: string[];
  approve: string;
  decline: string;
  confirmDecline: string;
  approveReady: boolean;
} {
  const one = items.length === 1;
  const unread = items.filter((i) => i.kind === "answer" && !shown.has(i.requestId)).length;
  return {
    ids: items.map((i) => i.requestId),
    approve:
      unread === 1
        ? "Show the answer first"
        : unread > 1
          ? `Show all ${unread} answers first`
          : one
            ? "Approve it"
            : `Approve all ${items.length}`,
    // No "…" (#574 item 9b): it read as words cut off.
    decline: one ? "Turn it down" : `Turn down all ${items.length}`,
    confirmDecline: one ? "Turn it down" : `Turn down all ${items.length}`,
    approveReady: unread === 0,
  };
}

// The line above the rest of the list, or null when the card is the only one.
export function alsoWaiting(n: number): string | null {
  if (n === 0) return null;
  return n === 1 ? "1 more is waiting" : `${n} more are waiting`;
}

// The Queue with nothing in it: calm, and where new requests come from (NS-296 slice 2).
export const QUEUE_EMPTY =
  "Nothing is waiting for you. When Northstar prepares something that needs your OK, it shows up here and on Activity.";

// Whether the card shows its choices (NS-296 slice 2, the security review). Approve sits in one
// place, so a request Paul hasn't opened never takes the card under his click: after a decision, or
// when the one he was reading was edited or closed, the next waits behind "Show it". `seenId` is the
// request Paul last opened; `decided` is whether his own decision just moved the card on.
export type CardState = { kind: "deciding" } | { kind: "next"; line: string | null };

export function cardState(
  currentId: string,
  seenId: string | null,
  decided: boolean,
  fromNotification = false,
): CardState {
  if (currentId === seenId) return { kind: "deciding" };
  if (decided) return { kind: "next", line: null };
  // A notification only opens the Queue (NS-296 slice 3): its request waits behind "Show it" too,
  // so neither a click nor a key decides something Paul hasn't opened here.
  if (fromNotification) return { kind: "next", line: "From your notification" };
  return {
    kind: "next",
    line: "The request you were looking at changed or was closed. If you edited it, the edited one is in the list.",
  };
}

// The Queue's keys (NS-296 slice 3, UX-043): each does what a visible button does. Enter on a row
// is the row's own "Look at this one" button, so it needs no key of its own here.
export const QUEUE_KEYS_HINT = "Keys you can press: A to approve, N for not this one, U to undo.";

export type QueueKeyAction = "approve" | "decline" | "undo" | "next_row" | "previous_row";

// One keydown, as far as the Queue cares.
export type QueueKeyEvent = {
  key: string;
  // Focus is in a text field, a select or editable text: the key is typing, not a choice.
  typing: boolean;
  // Focus is inside "Decide several at once", which has no keys.
  inBatch: boolean;
  // Focus is on one of the rows: only then do the arrow keys move between rows (elsewhere they
  // keep scrolling the page, so long previews stay readable from the keyboard).
  onRow: boolean;
  // Focus is on the card itself (its heading or one of its buttons). Approve and "Not this one"
  // act on the card's request, so they never act while focus is on a row, elsewhere or nowhere:
  // the request decided is always the one in front of Paul's focus, never one he only scrolled past.
  onCard: boolean;
  repeat: boolean;
  isComposing: boolean;
  // Ctrl, Meta (Cmd) or Alt held: the browser's or the system's shortcut, never ours.
  modified: boolean;
};

// What the Queue is showing when the key comes.
export type QueueKeyState = {
  busy: boolean;
  // The card's state, or null when nothing is waiting.
  card: CardState["kind"] | null;
  declining: boolean;
  // The card is current only because a notification named it and Paul hasn't opened it here.
  unopenedNotification: boolean;
  canUndo: boolean;
  rows: number;
};

// The action a key asks for, or null. It refuses whenever the key could decide by accident: while
// typing, held down, with a modifier, mid-composition, busy, in the batch section or the reason
// form, or on a request Paul hasn't opened ("Show it" first); and a and n only with focus on the card. Plain code, so every refusal is tested.
export function queueKey(event: QueueKeyEvent, state: QueueKeyState): QueueKeyAction | null {
  if (event.typing || event.inBatch || event.repeat || event.isComposing || event.modified) {
    return null;
  }
  if (state.declining) return null;
  const canDecide =
    event.onCard && !state.busy && state.card === "deciding" && !state.unopenedNotification;
  switch (event.key) {
    case "a":
      return canDecide ? "approve" : null;
    case "n":
      return canDecide ? "decline" : null;
    case "u":
      return !state.busy && state.canUndo ? "undo" : null;
    case "j":
      return state.rows > 0 ? "next_row" : null;
    case "k":
      return state.rows > 0 ? "previous_row" : null;
    case "ArrowDown":
      return event.onRow && state.rows > 0 ? "next_row" : null;
    case "ArrowUp":
      return event.onRow && state.rows > 0 ? "previous_row" : null;
    default:
      return null;
  }
}

// The row to focus after j/k: the next or previous one, staying at the ends; from no row, j starts
// at the first and k at the last.
export function nextRowIndex(current: number, rows: number, action: "next_row" | "previous_row") {
  if (current < 0) return action === "next_row" ? 0 : rows - 1;
  return action === "next_row" ? Math.min(current + 1, rows - 1) : Math.max(current - 1, 0);
}

// The edited request's id from an edit's answer (`{ requestId }`), or null when it isn't one.
const EditedBody = z.object({ requestId: z.string().min(1).max(64) });
export function editedRequestId(answer: unknown): string | null {
  const parsed = EditedBody.safeParse(answer);
  return parsed.success ? parsed.data.requestId : null;
}

// Who a request is for, as one line ("Backend Engineer at Example Corp"), or null when unknown
// (NS-296 slice 2b). Text only: the words come from a job posting.
export function whoFor(item: Pick<QueueItem, "jobTitle" | "company">): string | null {
  return feedSubject({ jobTitle: item.jobTitle ?? null, company: item.company ?? null });
}
