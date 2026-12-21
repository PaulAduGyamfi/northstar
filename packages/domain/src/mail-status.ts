import { APPLICATION_STATUSES, type ApplicationStatus, nextStatus } from "./application-status.js";

// What a linked job email does to its application's status (NS-164, INB-004 P2, INB-011). Plain
// code: the model only says what kind of message it is; this decides whether that moves the
// status, and whether the move happens by itself or waits for Paul.

// INB-003's message kinds: the same list as MAIL_KINDS in @northstar/inbox. A test in
// packages/funnel proves they match, since neither package depends on the other.
export type MailKind =
  | "confirmation"
  | "rejection"
  | "assessment"
  | "interview_request"
  | "scheduling"
  | "recruiter_inbound"
  | "follow_up_needed"
  | "offer"
  | "info_other";

// How the message was tied to the application. source "match": matchMail picked exactly one
// application by a tag, an already-linked thread or the company's own domain (its "linked"). Any
// other link (one Paul confirmed from the queue, one a model proposed) is "other". verifiedBy:
// matchMail's `verifiedBy` (NS-335), which domain a DMARC or aligned DKIM pass vouched for the
// sender: the company's own, only a shared ATS sender domain (which signs mail for every company on
// that ATS), or none. Never isAuthenticatedSender, which is true for any domain Gmail authenticated.
// A link stored before NS-335 has no record of who vouched: its reader gives null.
export type MailVerifiedBy = "company" | "ats" | null;
export type MailLink = { source: "match" | "other"; verifiedBy: MailVerifiedBy };

// Why an email that would move a status waits for Paul instead (NS-321, NS-335).
export type MailProposalReason =
  | "link_not_deterministic"
  | "sender_not_verified"
  | "sender_is_job_site"
  | "model_classified";
export const MAIL_PROPOSAL_REASONS: readonly MailProposalReason[] = [
  "link_not_deterministic",
  "sender_not_verified",
  "sender_is_job_site",
  "model_classified",
];

export type MailStatusChange =
  // Both INB-011 conditions hold: the status moves by itself.
  | { action: "apply"; to: ApplicationStatus }
  // The move is legal but unproven: it waits in the confirm queue for Paul.
  | { action: "propose"; to: ApplicationStatus; reason: MailProposalReason }
  // no_status: the kind says nothing about the status. same: it already has it. not_a_move: the
  // state machine doesn't allow it (backwards, after a terminal status, or before submission).
  | { action: "none"; reason: "no_status" | "same" | "not_a_move" };

// The status each kind points to. A scheduling or assessment mail means the process is under way;
// recruiter mail, follow-up reminders and everything else say nothing about the status.
const TARGET: Readonly<Record<MailKind, ApplicationStatus | null>> = {
  confirmation: "confirmed",
  rejection: "rejected",
  assessment: "in_process",
  interview_request: "in_process",
  scheduling: "in_process",
  offer: "offer",
  recruiter_inbound: null,
  follow_up_needed: null,
  info_other: null,
};

// The kinds this module knows, for the test in packages/funnel that compares them with the
// inbox's MAIL_KINDS.
export const MAIL_STATUS_KINDS = Object.keys(TARGET) as MailKind[];

// The kinds that point to a status (NS-321): the only ones worth reading back after sorting.
export const MAIL_KINDS_WITH_STATUS = MAIL_STATUS_KINDS.filter((k) => TARGET[k] !== null);

// Per kind with a status, the statuses an email of that kind can still move an application from
// (NS-321). The inbox run reads only those, so an email that can't move anything any more (a late
// confirmation, a second rejection) never comes back run after run.
export const MAIL_MOVABLE_FROM: ReadonlyArray<{
  kind: MailKind;
  from: readonly ApplicationStatus[];
}> = MAIL_KINDS_WITH_STATUS.map((kind) => {
  const to = TARGET[kind] as ApplicationStatus;
  return {
    kind,
    from: APPLICATION_STATUSES.filter((s) => s !== to && nextStatus(s, to).ok),
  };
});

// NS-427: a confirmation can also reach an application waiting at needs_human, which the state
// machine never lets an email move. There it may only clear a pressed may-have-gone form handoff
// (`mailClearsHandoff`, then `clearHandoffByMail` in packages/db, which checks the stop itself).
// Kept apart from MAIL_MOVABLE_FROM, so Paul's proposal queue never lists such an email.
export const MAIL_HANDOFF_FROM: { kind: MailKind; from: readonly ApplicationStatus[] } = {
  kind: "confirmation",
  from: ["needs_human"],
};

export const isMailKind = (v: unknown): v is MailKind =>
  typeof v === "string" && Object.hasOwn(TARGET, v);

export function mailStatusChange(input: {
  kind: MailKind;
  current: ApplicationStatus;
  link: MailLink;
}): MailStatusChange {
  const to = TARGET[input.kind];
  if (to === null) return { action: "none", reason: "no_status" };
  if (to === input.current) return { action: "none", reason: "same" };
  // Only moves the state machine allows: a late confirmation never pulls an application back
  // from in_process, and nothing moves one that was never submitted.
  if (!nextStatus(input.current, to).ok) return { action: "none", reason: "not_a_move" };
  // Only a deterministic match proves which application the mail is about.
  if (input.link.source !== "match") {
    return { action: "propose", to, reason: "link_not_deterministic" };
  }
  // INB-011: a tag or a thread says which application, not who wrote the mail.
  if (input.link.verifiedBy === null)
    return { action: "propose", to, reason: "sender_not_verified" };
  // NS-335: a shared ATS domain signs mail for every company on that ATS, so it proves the mail
  // came through the job site, not that this company wrote it. Only the company's own domain moves
  // a status by itself.
  // A receipt is the one exception (Paul, 2026-12-20): the deterministic link is the application's
  // own tag or thread, which only that company's posting was given, and "confirmed" only says the
  // application arrived. Every other kind from a job site's domain still waits for him.
  if (input.link.verifiedBy === "ats" && !(input.kind === "confirmation" && to === "confirmed"))
    return { action: "propose", to, reason: "sender_is_job_site" };
  return { action: "apply", to };
}

// Moves that end or nearly end an application: nothing leads out of `rejected`, and only
// `withdrawn` out of `offer`. A model's reading of an untrusted body is not enough for those.
const NEEDS_RULES: ReadonlySet<ApplicationStatus> = new Set(["rejected", "offer"]);

// What the inbox run does with one sorted email (NS-321): `mailStatusChange`, except that a move
// to `rejected` or `offer` happens by itself only when the rules sorted the email. When the model
// sorted it, the sender proves who wrote it but not what it means, so Paul confirms it.
export function mailStatusDecision(input: {
  kind: MailKind;
  current: ApplicationStatus;
  link: MailLink;
  classifiedBy: "rules" | "model";
}): MailStatusChange {
  const change = mailStatusChange(input);
  if (change.action === "apply" && NEEDS_RULES.has(change.to) && input.classifiedBy !== "rules") {
    return { action: "propose", to: change.to, reason: "model_classified" };
  }
  return change;
}

// Whether a sorted email may clear a handoff (NS-427, Paul's audit of 2026-12-10): a confirmation
// the rules sorted (never the model's reading of an untrusted body), linked by matchMail and
// vouched for by the company or independently checked against an authenticated ATS tag. Only the
// strictest email says a stopped application went out; packages/db checks the stop itself (a
// pressed may-have-gone form handoff, pressed before the email came).
export function mailClearsHandoff(input: {
  kind: MailKind;
  current: ApplicationStatus;
  link: MailLink;
  taggedReceipt?: boolean;
  classifiedBy: "rules" | "model";
}): boolean {
  return (
    input.kind === "confirmation" &&
    input.current === "needs_human" &&
    input.link.source === "match" &&
    (input.link.verifiedBy === "company" ||
      (input.link.verifiedBy === "ats" && input.taggedReceipt === true)) &&
    input.classifiedBy === "rules"
  );
}
