import { z } from "zod";
import { waitedFor } from "./approvals";
import { safeHref } from "./handoffs";
import { JobFit } from "./job-fit";
import { APPLICATION_STATUSES, STATUS_WORDS } from "./pipeline";

// The unified job inbox (NS-165, INB-006): the API's answer and the plain words the page shows.
// Gmail ids, counts, steps and flags only: no subject, sender or body exists to show.

// A recruiter grade (NS-238, REC-002): the letter, reason codes and confidence.
const Grade = z.object({
  grade: z.enum(["A", "B", "C", "D", "F"]),
  reasons: z.array(z.string()),
  confidence: z.enum(["normal", "low"]),
  // The grader's own letter, only when Paul's learned weights changed it (NS-238 item 3 slice 3).
  systemGrade: z.enum(["A", "B", "C", "D", "F"]).optional(),
  // Paul's own letter (NS-238 item 3), absent until he regrades.
  paulGrade: z.enum(["A", "B", "C", "D", "F"]).optional(),
});
export type GradeView = z.infer<typeof Grade>;

const Thread = z.object({
  gmailThreadId: z.string().regex(/^[0-9a-f]{1,32}$/),
  gmailUrl: z.string(),
  messages: z.number(),
  lastReceivedAt: z.string(),
  step: z.enum(["tag", "thread", "sender", "paul"]),
  vouchedBy: z.enum(["company", "ats"]).nullable(),
  kind: z.string().nullable(),
  recruiterGrade: Grade.optional(),
});

const Application = z.object({
  applicationId: z.uuid(),
  fit: JobFit,
  jobTitle: z.string().nullable(),
  company: z.string().nullable(),
  status: z.enum(APPLICATION_STATUSES),
  startedBy: z.enum(["northstar", "outside", "recruiter_inbound"]).nullable(),
  submittedVia: z.enum(["auto", "approved", "handoff", "by_hand"]).nullable(),
  threads: z.array(Thread),
});
export type InboxApplicationView = z.infer<typeof Application>;

const Queued = z.object({
  gmailThreadId: z.string().regex(/^[0-9a-f]{1,32}$/),
  gmailUrl: z.string(),
  messages: z.number(),
  lastReceivedAt: z.string(),
  reason: z.enum(["unknown_tag", "ambiguous", "no_match"]),
  recruiterGrade: Grade.optional(),
});

export const InboxBody = z.object({ applications: z.array(Application), queued: z.array(Queued) });
export type InboxView = z.infer<typeof InboxBody>;

// The origin badge (INB-008): who started the application and how it went out.
export function originBadge(a: Pick<InboxApplicationView, "startedBy" | "submittedVia">): string {
  if (a.startedBy === null) return "Not sure who started it";
  if (a.startedBy === "outside") return "Outside Northstar";
  if (a.startedBy === "recruiter_inbound") return "From a recruiter";
  if (a.submittedVia === "by_hand") return "Started by Northstar · you applied by hand";
  if (a.submittedVia === "auto") return "Started by Northstar · sent by a rule you set";
  if (a.submittedVia === "approved") return "Started by Northstar · you approved";
  if (a.submittedVia === "handoff") return "Started by Northstar · you finished it";
  return "Started by Northstar";
}

// How a thread was tied to its application (NS-158's steps), in words. Shown only behind "Show
// details" (NS-301): a newcomer needs the email, not how it was matched.
const STEP_WORDS = {
  tag: "by the address Northstar gave this application",
  thread: "by an earlier email in the same conversation",
  sender: "by the company's own email address",
  // He linked it from the confirm queue (NS-262).
  paul: "by you",
} as const;

// Why a thread waits for Paul (the confirm queue's reasons), in words.
const REASON_WORDS = {
  unknown_tag: "went to an address Northstar doesn't recognize",
  ambiguous: "could be about more than one of your applications",
  no_match: "doesn't match any of your applications",
} as const;

// What an empty inbox says (NS-301): what will appear here, in a newcomer's words.
// Mail comes in only when Paul checks his inbox from Northstar (`funnel inbox`, #400: Gmail consent
// each run, no schedule), so the empty state says that, without the command.
export const INBOX_EMPTY = `Emails about your applications show up here, grouped by job. That includes replies from companies and notes from recruiters. Northstar checks for new email while it is running. Nothing has come in yet.`;

// Each grade reason (gradeRecruiterMessage's codes) in words. An unknown code is left out, never
// shown raw.
export const GRADE_REASON_WORDS: Record<string, string> = {
  "title:exact": "the title matches",
  "title:partial": "the title partly matches",
  "title:none": "the title doesn't match",
  "title:unknown": "no title given",
  "title:level_mismatch": "a different level",
  "pay:ok": "pay meets the least you'd take",
  "pay:below": "pay under the least you'd take",
  "pay:unknown": "no pay given",
  "place:ok": "the place fits",
  "place:mismatch": "the place doesn't fit",
  "place:unknown": "no place given",
  "sender:agency": "an agency recruiter",
  "sender:in_house": "an in-house recruiter",
  "sender:unknown": "agency or in-house not stated",
  "personal:yes": "written for you",
  "personal:no": "not written for you",
  "company:named": "names the company",
  "company:unnamed": "doesn't name the company",
  dealbreaker: "hits one of your dealbreakers",
  "red_flag:upfront_fee": "asks for a fee",
  "red_flag:sensitive_data": "asks for sensitive data",
  "red_flag:vague_role": "the role is vague",
  "red_flag:unpaid_work": "asks for unpaid work",
};

// "Good fit (B): the title matches, no pay given", plus "(not much detail)" when two or more
// of title, pay and place were unknown (UX-014: every grade has a why).
export function gradeWords(g: GradeView): string {
  // Own keys only, so "constructor" or "toString" can't read the prototype.
  const why = g.reasons
    .flatMap((r) => (Object.hasOwn(GRADE_REASON_WORDS, r) ? [GRADE_REASON_WORDS[r] as string] : []))
    .join(", ");
  const low = g.confidence === "low" ? " (not much detail)" : "";
  // Weights learned from his regrades moved it: say from what, so the letter has its why (UX-014).
  const adjusted = g.systemGrade ? `, changed from ${g.systemGrade} by your own grades` : "";
  return `${letterWords(g.grade)}${adjusted}${why ? `: ${why}` : ""}${low}`;
}

// A letter with what it means (NS-328 slice 4g, Paul on #656): a bare "C" means nothing without
// a key. An unknown letter is shown as it is, with no meaning guessed.
const LETTER_MEANING: Record<string, string> = {
  A: "Great fit",
  B: "Good fit",
  C: "Fair fit",
  D: "Poor fit",
  F: "Not for you",
};
export function letterWords(letter: string): string {
  return Object.hasOwn(LETTER_MEANING, letter)
    ? `${LETTER_MEANING[letter] as string} (${letter})`
    : letter;
}

export type ThreadRow = {
  key: string;
  // Null when the link isn't https to Gmail: the row then shows no link.
  href: string | null;
  // The count is already part of an uncategorized thread's heading.
  messages: string | null;
  received: string;
  linked: string;
  // Why Northstar can't vouch for the sender (INB-011, NS-345): "" only when the company's own
  // domain vouched for a message; a job site's shared mail domain vouches for every company on it.
  unverified: string;
  kind: string;
  // The recruiter grade in words (NS-238); absent when the thread has none.
  grade?: string;
  // Paul's own letter in words (NS-238 item 3); absent until he regrades.
  paulGrade?: string;
};

// Only the company's own domain is trusted (NS-345, the rule status moves follow), so only it
// shows no warning.
const UNVERIFIED_WORDS = {
  company: "",
  ats: "It came through the job site's mail, so Northstar can't be sure who sent it",
  none: "Northstar couldn't confirm who sent it",
} as const;

const messages = (n: number) => `${n} ${n === 1 ? "message" : "messages"}`;
const received = (at: string, nowMs: number) => {
  const waited = waitedFor(at, nowMs);
  return waited === "just now" ? "last one just now" : `last one ${waited} ago`;
};
// Only an https link to Gmail itself: safeHref parses it, and the host must be exactly Gmail's.
const gmailHref = (url: string) => {
  const href = safeHref(url);
  return href !== null && new URL(href).hostname === "mail.google.com" ? href : null;
};

export function threadRows(a: InboxApplicationView, nowMs: number): ThreadRow[] {
  return a.threads.map((t) => ({
    key: t.gmailThreadId,
    href: gmailHref(t.gmailUrl),
    ...threadSummary(a, t),
    received: received(t.lastReceivedAt, nowMs),
    linked: `Linked ${STEP_WORDS[t.step]}`,
    unverified: UNVERIFIED_WORDS[t.vouchedBy ?? "none"],
    ...(t.recruiterGrade ? { grade: gradeWords(t.recruiterGrade) } : {}),
    ...paulWords(t.recruiterGrade),
  }));
}

// Use known application context when mail has no useful category. The stage belongs
// to the application, so this never claims an invite, a decision or a verified sender.
function threadSummary(a: InboxApplicationView, thread: InboxApplicationView["threads"][number]) {
  const { kind } = thread;
  const count = messages(thread.messages);
  if (kind === null || kind === "verification" || Object.hasOwn(KIND_WORDS, kind)) {
    return { kind: kindWords(kind), messages: count };
  }
  const topic =
    a.status === "in_process" ? "Interview stage" : (a.company ?? a.jobTitle ?? "Application");
  return { kind: `${topic} · ${count}`, messages: null };
}

// INB-003's mail kinds (MailKind in packages/domain) in a newcomer's words (NS-301), never the
// code. An unknown kind reads as other news, never raw.
const KIND_WORDS: Record<string, string> = {
  confirmation: "They got your application",
  rejection: "They closed the application",
  assessment: "A test or assignment",
  interview_request: "They want to interview you",
  scheduling: "Setting up a time",
  recruiter_inbound: "A recruiter reaching out",
  follow_up_needed: "Waiting for your reply",
  offer: "An offer",
};

// A thread's newest kind in words. `verification` (NS-271) is verification mail left alone for
// the Verification Catcher, not a mail kind; it matches `VERIFICATION_KIND` in packages/db's
// inbox-read.ts (the web app doesn't import packages/db).
export function kindWords(kind: string | null): string {
  if (kind === null) return "Not sorted yet";
  if (kind === "verification") return "Email with a code or sign-in link, left alone";
  return Object.hasOwn(KIND_WORDS, kind) ? (KIND_WORDS[kind] as string) : "Other news about it";
}

// "Your grade: Poor fit (D)", only when Paul regraded the thread's graded message.
function paulWords(g: GradeView | undefined): { paulGrade?: string } {
  return g?.paulGrade ? { paulGrade: `Your grade: ${letterWords(g.paulGrade)}` } : {};
}

export type QueuedRow = {
  key: string;
  href: string | null;
  messages: string;
  received: string;
  why: string;
  grade?: string;
  paulGrade?: string;
};

export function queuedRows(queued: InboxView["queued"], nowMs: number): QueuedRow[] {
  return queued.map((q) => ({
    key: q.gmailThreadId,
    href: gmailHref(q.gmailUrl),
    messages: messages(q.messages),
    received: received(q.lastReceivedAt, nowMs),
    why: `This email ${REASON_WORDS[q.reason]}`,
    ...(q.recruiterGrade ? { grade: gradeWords(q.recruiterGrade) } : {}),
    ...paulWords(q.recruiterGrade),
  }));
}

// "Backend Engineer at Example Corp", with plain fallbacks for a draft job.
export function applicationTitle(a: Pick<InboxApplicationView, "jobTitle" | "company">): string {
  const title = a.jobTitle ?? "Untitled job";
  return a.company ? `${title} at ${a.company}` : title;
}

export const statusWord = (a: Pick<InboxApplicationView, "status">) => STATUS_WORDS[a.status];

// The open applications a queued thread can be linked to (NS-262), as GET /inbox/link-targets
// answers them.
export const LinkTargetsBody = z.object({
  items: z.array(
    z.object({
      fit: JobFit,
      applicationId: z.uuid(),
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
    }),
  ),
});
export type LinkTargetView = z.infer<typeof LinkTargetsBody>["items"][number];

export type QueueChoice = "link" | "dismiss";

// What Paul's choice did, in words: a repeat (nothing left to decide) says so.
export function decidedMessage(choice: QueueChoice, recorded: number): string {
  if (recorded === 0) return "Already decided: nothing in that conversation was waiting.";
  const what = recorded === 1 ? "1 email" : `${recorded} emails`;
  return choice === "link"
    ? `Linked ${what} to the application. Linking doesn't change where the application stands.`
    : `Dismissed ${what}. They leave this list.`;
}

// Why the choice didn't go through, from the API's error code.
export function decideProblem(code: unknown): string {
  if (code === "not_found") return "That email isn't waiting anymore. The list is reloaded.";
  if (code === "unknown_application") return "That application isn't one of yours anymore.";
  if (code === "application_closed")
    return "That application is closed (rejected or withdrawn): pick another.";
  if (code === "unavailable") return "Northstar couldn't save that right now. Try again.";
  return "That didn't go through. Try again.";
}

// Paul's regrade of a recruiter email (NS-238 item 3), in words. It only records his letter:
// nothing is drafted, sent or archived because of it.
export const REGRADE_LETTERS = ["A", "B", "C", "D", "F"] as const;
export type RegradeLetter = (typeof REGRADE_LETTERS)[number];

export function regradedMessage(grade: RegradeLetter, recorded: boolean): string {
  return recorded
    ? `Saved your grade: ${letterWords(grade)}. Nothing is sent.`
    : `Your grade was already ${letterWords(grade)}.`;
}

export function regradeProblem(code: unknown): string {
  if (code === "not_graded") return "That conversation has no graded email to grade.";
  if (code === "unavailable") return "Northstar couldn't save that right now. Try again.";
  return "That didn't go through. Try again.";
}

// Emails that may change where an application stands (NS-321 slice 2), as
// GET /inbox/status-proposals answers them. Ids, the kind, both statuses and a reason code only.
export const ProposalsBody = z.object({
  items: z.array(
    z.object({
      gmailMessageId: z.string().regex(/^[0-9a-f]{1,32}$/),
      gmailUrl: z.string().nullable(),
      applicationId: z.uuid(),
      fit: JobFit,
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
      kind: z.string(),
      status: z.enum(APPLICATION_STATUSES),
      filedStatus: z.enum(APPLICATION_STATUSES),
      to: z.enum(APPLICATION_STATUSES),
      reason: z.string(),
      proposedAt: z.string(),
    }),
  ),
});
export type ProposalView = z.infer<typeof ProposalsBody>["items"][number];

export const PROPOSALS_TITLE = "Did this email change anything?";
export const PROPOSALS_INTRO =
  "Northstar didn't move these by itself. Say yes to move the application, or no to leave it.";

// What the email may mean, by the status it points to. Never "rejected": a closed application
// is neutral (UX-045).
const MEANS: Partial<Record<ProposalView["to"], string>> = {
  confirmed: "It may mean the company got your application.",
  in_process: "It may mean you're interviewing for this job.",
  offer: "It may mean you got an offer.",
  rejected: "It may mean the application is closed.",
};

// Why Northstar asks instead of moving it, by reason code. An unknown code says nothing.
const WHY: Record<string, string> = {
  link_not_deterministic: "You linked this email yourself, so Northstar asks first.",
  sender_not_verified: "Northstar couldn't check who sent it.",
  // NS-335: the job site's mail service vouched for it, not the company itself.
  sender_is_job_site:
    "It came through the job site's mail, so Northstar couldn't check the company sent it.",
  model_classified: "Northstar wants you to check how it read this email.",
};

export type ProposalRow = {
  fit: ProposalView["fit"];
  key: string;
  href: string | null;
  // The status the page shows; a "Yes" sends it, so nothing moves if it changed since.
  status: ProposalView["status"];
  title: string;
  // Where the application stands now, only when it moved on since the email came.
  movedOn: string | null;
  kind: string;
  means: string;
  why: string | null;
  received: string;
};

export function proposalRows(items: ProposalView[], nowMs: number): ProposalRow[] {
  return items.map((p) => {
    const waited = waitedFor(p.proposedAt, nowMs);
    return {
      key: p.gmailMessageId,
      fit: p.fit,
      href: p.gmailUrl === null ? null : gmailHref(p.gmailUrl),
      status: p.status,
      title: applicationTitle(p),
      movedOn:
        p.status === p.filedStatus
          ? null
          : `It has moved on since this email came: it's now ${STATUS_WORDS[p.status]}.`,
      kind: kindWords(p.kind),
      means: MEANS[p.to] ?? "It may change where the application stands.",
      why: Object.hasOwn(WHY, p.reason) ? (WHY[p.reason] as string) : null,
      received: waited === "just now" ? "found just now" : `found ${waited} ago`,
    };
  });
}

export type ProposalChoice = "confirm" | "dismiss";

// What Paul's choice did, in words.
export function proposalDecided(choice: ProposalChoice): string {
  return choice === "confirm"
    ? "Moved. You can see it in Applications."
    : "Left as it was. It leaves this list.";
}

// Why the choice didn't go through, from the API's error code.
export function proposalProblem(code: unknown): string {
  if (code === "already_decided") return "That was already decided, so nothing changed.";
  if (code === "no_longer_applies")
    return "The application moved on since you looked, so nothing changed. Reload the page to see it.";
  if (code === "not_found") return "That email isn't waiting anymore, so nothing changed.";
  if (code === "unavailable") return "Northstar couldn't save that right now. Try again.";
  return "That didn't go through. Try again.";
}
