import { z } from "zod";
import { SUBMISSION_ATS } from "./apply-package.js";
import { APPROVAL_KINDS, type ApprovalKind } from "./approval.js";
import { HANDOFF_STOP_WORDS } from "./feed.js";
import type { MailKind } from "./mail-status.js";

// What a web push carries (NS-193, ADR-0032 item 4): a kind, an id and codes from fixed lists,
// nothing else. Never a URL, company, job title, email text or anything Paul typed: push
// services and the lock screen may show what a push holds, and only fixed words are ever shown.
// Each later kind (#180) adds a member here with its own fixed words.

// The challenges a handoff opens for (CHALLENGE_REASONS in packages/db, ADR-0003).
export const PUSH_CHALLENGES = ["captcha", "login", "mfa", "account"] as const;
export type PushChallenge = (typeof PUSH_CHALLENGES)[number];

// The other stops a handoff opens for (NS-361, NS-383): required questions the package didn't
// answer, and every stop after the browser was reached. Pushed since NS-383 slice 2. Never
// `status_conflict`: nothing was tried, so it opens no handoff.
export const PUSH_ENDINGS = [
  "unmapped_required",
  "form_changed",
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
] as const;
export type PushEnding = (typeof PUSH_ENDINGS)[number];

// Every reason a handoff push may carry: HANDOFF_REASONS in packages/db, held equal by a test there.
export const PUSH_HANDOFF_REASONS = [...PUSH_CHALLENGES, ...PUSH_ENDINGS] as const;
export type PushHandoffReason = (typeof PUSH_HANDOFF_REASONS)[number];

// The stops where the form may already have gone out (MAY_HAVE_GONE_REASONS in packages/db): their
// push asks Paul to check before he sends it again, as the card does.
export const PUSH_MAY_HAVE_GONE: readonly PushEnding[] = [
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
];

// A push's JSON is small and fixed in shape: anything longer is not one of ours.
export const MAX_PUSH_PAYLOAD_BYTES = 256;

const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

// A new open handoff (NS-193): which ATS form stopped and why. `strict` refuses any other key, so
// no field can smuggle a URL or a name in. Since NS-602 it also names the stopped application, by
// id only, so a tap opens that application's own page and its card.
export const HandoffPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("handoff"),
    id: Uuid,
    application: Uuid,
    // A deterministic ATS, or `generic` for a job site the general filler opened (NS-316 slice 6).
    ats: z.enum(SUBMISSION_ATS),
    reason: z.enum(PUSH_HANDOFF_REASONS),
  })
  .strict();
export type HandoffPush = z.infer<typeof HandoffPush>;

// The request kinds a push may name (NS-204): the Queue's own, never `vault_reveal`, which is
// filed, approved and used in one transaction and never waits in the Queue, and never
// `career_dna_publish` (NS-525, ADR-0081 item 2): publishing is approved only on its own card in
// the app, never from a notification. Each is named, since a new kind is included by default.
const NEVER_PUSHED = [
  "vault_reveal",
  "career_dna_publish",
] as const satisfies readonly ApprovalKind[];
type NeverPushed = (typeof NEVER_PUSHED)[number];
export const PUSH_REQUEST_KINDS = APPROVAL_KINDS.filter(
  (k): k is Exclude<ApprovalKind, NeverPushed> => !(NEVER_PUSHED as readonly string[]).includes(k),
);
export type PushRequestKind = (typeof PUSH_REQUEST_KINDS)[number];

// A request waiting in Paul's Queue (NS-204, APR-003): its id and its kind code, nothing else.
// A push never approves: tapping it only opens the request in the Queue, where Paul approves it
// himself through the session-only decide endpoint (decision on #162).
export const ApprovalPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("approval"),
    id: Uuid,
    request: z.enum(PUSH_REQUEST_KINDS),
  })
  .strict();
export type ApprovalPush = z.infer<typeof ApprovalPush>;

// The most requests one overflow push may count (NS-204 slice 2): the notifier reads at most this
// many waiting requests a pass.
export const MAX_WAITING_MORE = 200;

// More waiting requests than a pass pushes one by one (NS-204 slice 2): how many, nothing else.
// A tap opens the Queue, where each one is listed; it names no request and approves nothing.
export const ApprovalsWaitingPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("approvals_waiting"),
    more: z.number().int().min(1).max(MAX_WAITING_MORE),
  })
  .strict();
export type ApprovalsWaitingPush = z.infer<typeof ApprovalsWaitingPush>;

// Quick items (NS-353): the routine requests waiting in To approve (answers, follow-up emails,
// prep times), pushed together at most once a day instead of one by one. How many, nothing else; a
// tap opens To approve, where they sit on one card. It names no request and approves nothing.
export const QuickItemsPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("quick_items"),
    count: z.number().int().min(1).max(MAX_WAITING_MORE),
  })
  .strict();
export type QuickItemsPush = z.infer<typeof QuickItemsPush>;

// The oldest age a fresh-job push names: an alert is for a job under an hour old, but one held for
// quiet hours goes out later (packages/sources alerts.ts), so a day is the bound.
export const MAX_FRESH_AGE_MINUTES = 24 * 60;

// A fresh-job alert (NS-199 item 1, SRC-015): the job's id, its age at the alert in whole minutes
// and its fit score, the numbers the feed line shows. Never a title, company, place or URL.
export const FreshJobPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("fresh_job"),
    id: Uuid,
    age: z.number().int().min(0).max(MAX_FRESH_AGE_MINUTES),
    fit: z.number().int().min(0).max(100),
  })
  .strict();
export type FreshJobPush = z.infer<typeof FreshJobPush>;

// An application Northstar sent (NS-374 item 23): the application's id, nothing else. Only a
// submission the Apply Gateway made is pushed, never Paul's own "I submitted it". A tap opens the
// application's page, where "What was sent" is.
export const AppliedPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("applied"),
    id: Uuid,
  })
  .strict();
export type AppliedPush = z.infer<typeof AppliedPush>;

// What a company's answer was about, as a code (NS-374 item 23). A rejection reads as `other`, so
// the lock screen never says "rejected" (UX-045).
export const PUSH_REPLY_ABOUT = ["interview", "assessment", "offer", "other"] as const;
export type PushReplyAbout = (typeof PUSH_REPLY_ABOUT)[number];

// The mail kinds that are a company answering an application, with what each push says it is
// about. A confirmation (an automatic receipt) and recruiter mail are never pushed as a reply.
export const PUSH_REPLY_KINDS: Readonly<Partial<Record<MailKind, PushReplyAbout>>> = {
  interview_request: "interview",
  scheduling: "interview",
  assessment: "assessment",
  offer: "offer",
  rejection: "other",
  follow_up_needed: "other",
  info_other: "other",
};

// What a reply push says it is about, or null for a kind that is never pushed as a reply.
export function replyAboutOf(kind: string): PushReplyAbout | null {
  return Object.hasOwn(PUSH_REPLY_KINDS, kind)
    ? (PUSH_REPLY_KINDS[kind as MailKind] ?? null)
    : null;
}

// A company wrote back about one of Paul's applications (NS-374 item 23): the sorted email's
// stored classification id and what it is about, nothing else. Never a company, subject or
// sender. A tap opens the Inbox.
export const ReplyPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("reply"),
    id: Uuid,
    about: z.enum(PUSH_REPLY_ABOUT),
  })
  .strict();
export type ReplyPush = z.infer<typeof ReplyPush>;

// A company confirmed it got one of Paul's applications (#794: "I get a confirmation email from
// the company oh, thank you for applying … without me even doing anything"): the application's id
// and whether the confirmation was checked, nothing else, never a company or subject. `checked`:
// the company's own mail domain vouched for the email and it moved the application to confirmed,
// so a tap opens the application. Otherwise the email only may confirm it (a proposal Paul decides
// in the Inbox), so the words say "may" and a tap opens the Inbox.
export const ConfirmedPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("confirmed"),
    id: Uuid,
    checked: z.boolean(),
  })
  .strict();
export type ConfirmedPush = z.infer<typeof ConfirmedPush>;

// The most items one "needs your attention" push may count (NS-374 item 23): the notifier claims
// at most this many a push.
export const MAX_ATTENTION_PER_PUSH = 50;

// Things that need Paul (NS-374 item 23): stuck work, an email that may change an application, a
// package stopped for him, a Google sign-in that broke. How many, nothing else; a tap opens
// Status, which lists the stuck work and the sign-in and links on to the rest (an email to decide
// is in the Inbox, a stopped package on its application). It names nothing and acts on nothing.
export const AttentionPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("attention"),
    count: z.number().int().min(1).max(MAX_ATTENTION_PER_PUSH),
  })
  .strict();
export type AttentionPush = z.infer<typeof AttentionPush>;

// The checks a person can pass in the app while the browser waits (NS-602, ADR-0003): a puzzle
// that the person solves, or a code the site emailed that the person types. Codes only.
export const PUSH_LIVE_CHECKS = ["captcha", "email_code"] as const;
export type PushLiveCheck = (typeof PUSH_LIVE_CHECKS)[number];

// The browser is waiting right now for Paul to pass a job site's check (NS-602 item 1): the
// application's id and which check, nothing else. Never the site, a puzzle or a code. A tap
// opens the application's page; Paul passes the check himself, Northstar never answers it.
export const LiveCheckPush = z
  .object({
    v: z.literal(1),
    kind: z.literal("live_check"),
    id: Uuid,
    check: z.enum(PUSH_LIVE_CHECKS),
  })
  .strict();
export type LiveCheckPush = z.infer<typeof LiveCheckPush>;

export const PushPayload = z.discriminatedUnion("kind", [
  z
    .object({
      v: z.literal(1),
      kind: z.literal("application_summary"),
      sent: z.number().int().min(0).max(1000),
      confirmed: z.number().int().min(0).max(1000),
    })
    .strict(),
  z
    .object({
      v: z.literal(1),
      kind: z.literal("application_waiting"),
      count: z.number().int().min(2).max(MAX_WAITING_MORE),
    })
    .strict(),
  HandoffPush,
  ApprovalPush,
  ApprovalsWaitingPush,
  QuickItemsPush,
  FreshJobPush,
  AppliedPush,
  ReplyPush,
  ConfirmedPush,
  AttentionPush,
  LiveCheckPush,
]);
export type PushPayload = z.infer<typeof PushPayload>;

// The payload as the sender encrypts it, or null when it isn't one of ours or is too long.
export function encodePushPayload(payload: unknown): string | null {
  const parsed = PushPayload.safeParse(payload);
  if (!parsed.success) return null;
  // Re-serialized from the parsed value, so key order and content are ours, not the caller's.
  const json = JSON.stringify(parsed.data);
  return Buffer.byteLength(json, "utf8") <= MAX_PUSH_PAYLOAD_BYTES ? json : null;
}

// Where it stopped, in the shown feed line's own words (feed.ts HANDOFF_STOP_WORDS, NS-432), so a
// push and its feed line read the same: "Finish it yourself: a check that you're a person".
function stopWords(reason: PushHandoffReason): string {
  const words = Object.hasOwn(HANDOFF_STOP_WORDS, reason)
    ? (HANDOFF_STOP_WORDS[reason] ?? "a step only you can finish")
    : "a step only you can finish";
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const MAY_HAVE_GONE: ReadonlySet<string> = new Set(PUSH_MAY_HAVE_GONE);

export type PushWords = { title: string; body: string; tag: string };

// "12 min ago" under an hour, then whole hours, then whole days: the fresh-job feed line's words
// (packages/db alert-write.ts re-exports it), so a push and its feed line read the same.
export function ageText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h ago`;
  return `${Math.floor(m / (24 * 60))} days ago`;
}

// The notification's words: fixed sentences chosen by codes and numbers. `tag` lets a repeated
// push replace the earlier notification instead of stacking. The service worker keeps a copy of
// these words (apps/web/public/sw.js, with a test that they agree).
export function pushWords(payload: PushPayload): PushWords {
  if (payload.kind === "application_summary")
    return {
      title: "Application update",
      body: `Today: ${payload.sent} sent, ${payload.confirmed} confirmed`,
      tag: "application_summary",
    };
  if (payload.kind === "application_waiting")
    return {
      title: "Waiting for your approval",
      body: `${payload.count} applications are waiting.`,
      tag: "application_waiting",
    };

  if (payload.kind === "approval") {
    return {
      title: "Waiting for your approval",
      body: `${REQUEST_WORDS[payload.request]} is waiting for you. Open it to review and approve.`,
      tag: `approval:${payload.id}`,
    };
  }
  if (payload.kind === "approvals_waiting") {
    const n = payload.more;
    return {
      title: "Waiting for your approval",
      body: `${n} more ${n === 1 ? "request is" : "requests are"} waiting in the Queue. Open it to review them.`,
      // One tag for every overflow push: a newer one replaces the older instead of stacking.
      tag: "approvals_waiting",
    };
  }
  if (payload.kind === "quick_items") {
    const n = payload.count;
    return {
      title: "Quick items to approve",
      body: `${n} quick ${n === 1 ? "item is" : "items are"} waiting. Open Review.`,
      // One tag for every day's push: a newer one replaces the older instead of stacking.
      tag: "quick_items",
    };
  }
  if (payload.kind === "attention") {
    const n = payload.count;
    return {
      title: "Needs your attention",
      body: `${n} ${n === 1 ? "thing needs" : "things need"} you in Northstar. Open it to see them.`,
      // One tag for every such push: a newer one replaces the older instead of stacking.
      tag: "attention",
    };
  }
  if (payload.kind === "applied") {
    return {
      title: "Application sent",
      body: "Northstar sent one of your applications. Open it to see what was sent.",
      tag: `applied:${payload.id}`,
    };
  }
  if (payload.kind === "reply") {
    return {
      title: "A company wrote back",
      body: `${REPLY_WORDS[payload.about]} Open the Inbox to read it.`,
      tag: `reply:${payload.id}`,
    };
  }
  if (payload.kind === "confirmed") {
    return payload.checked
      ? {
          title: "Application confirmed",
          body: "A company wrote to say it got your application. Open it to see where it stands.",
          tag: `confirmed:${payload.id}`,
        }
      : {
          title: "An email may confirm an application",
          body: "Check it in the Inbox to say whether it does.",
          tag: `confirmed:${payload.id}`,
        };
  }
  if (payload.kind === "live_check") {
    return {
      title: "Finish a check now",
      body: `${LIVE_CHECK_WORDS[payload.check]} You have 2 minutes. Open Northstar now.`,
      tag: `live_check:${payload.id}`,
    };
  }
  if (payload.kind === "fresh_job") {
    return {
      title: "A fresh job fits you",
      // The feed line's own numbers ("Posted 12 min ago · Fit 88"), never the job's name.
      body: `Posted ${ageText(payload.age)} · Fit ${payload.fit}. Open Northstar to see it.`,
      tag: `fresh_job:${payload.id}`,
    };
  }
  return {
    title: "Finish it yourself",
    body: `${stopWords(payload.reason)}. ${
      MAY_HAVE_GONE.has(payload.reason)
        ? "Open Northstar and check before you send it again."
        : "Open Northstar to finish it."
    }`,
    tag: `handoff:${payload.id}`,
  };
}

// What a company's answer was about, in fixed words (NS-374 item 23). Never "rejected": a closed
// application is neutral (UX-045).
const REPLY_WORDS: Record<PushReplyAbout, string> = {
  interview: "A company wants to talk about an interview.",
  assessment: "A company sent you an assessment.",
  offer: "A company wrote about an offer.",
  other: "A company replied about one of your applications.",
};

// Which check waits, in fixed words (NS-602). The site's name is never said.
const LIVE_CHECK_WORDS: Record<PushLiveCheck, string> = {
  captcha: "A job site wants to see that you're a person.",
  email_code: "A job site emailed you a code to type in.",
};

// Each request kind in fixed words (NS-204), as the Queue names them.
const REQUEST_WORDS: Record<PushRequestKind, string> = {
  application_package: "An application",
  answer: "An answer for your bank",
  email_reply: "An email reply",
  outreach: "An outreach message",
  profile_fix: "A profile fix",
  growth_plan: "A growth plan",
  prep_plan: "An interview prep plan",
};

// Where a tap opens (NS-204): the Queue with that request marked, built from the parsed id only,
// never from text in a push; the overflow push opens the Queue itself. A handoff opens its
// application's page (NS-602) and a fresh job Today, where the feed lives. An application sent opens its own page
// (NS-374 item 23), a reply the Inbox, and "needs your attention" Status.
export function pushPath(payload: PushPayload): string {
  if (payload.kind === "approval") return `/approvals?request=${payload.id}`;
  // A stop for Paul opens its application's page, where its card is (NS-602).
  if (payload.kind === "handoff") return `/pipeline/${payload.application}`;
  if (payload.kind === "applied") return `/pipeline/${payload.id}`;
  // A check waiting now opens its application's page, where the check is (NS-602).
  if (payload.kind === "live_check") return `/pipeline/${payload.id}`;
  if (payload.kind === "reply") return "/inbox";
  if (payload.kind === "confirmed") return payload.checked ? `/pipeline/${payload.id}` : "/inbox";
  if (payload.kind === "attention") return "/health";
  if (payload.kind === "application_waiting") return "/approvals";
  return payload.kind === "approvals_waiting" || payload.kind === "quick_items"
    ? "/approvals"
    : "/";
}

// An application's notification has two buttons (NS-325, ADR-0041): "Approve" opens the approve
// page for that one request, and "See it" opens its card in To approve, where its resume is. Every
// other push has none, so a reply, answer or prep plan is never approved from a notification.
export type PushAction = { action: "approve" | "see"; title: string };
export function pushActions(payload: PushPayload): PushAction[] {
  if (payload.kind !== "approval" || payload.request !== "application_package") return [];
  return [
    { action: "approve", title: "Approve" },
    { action: "see", title: "See it" },
  ];
}

// Where "Approve" opens: the approve page for the request the push named, built from the parsed
// id only; null for every push without that button. The page never acts on load.
export function pushApprovePath(payload: PushPayload): string | null {
  return pushActions(payload).length > 0 && payload.kind === "approval"
    ? `/approvals/approve?request=${payload.id}`
    : null;
}
