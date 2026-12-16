import {
  type ApplicationId,
  type ApplicationStatus,
  type CandidateId,
  isApplicationStatus,
  isMailKind,
  MAIL_MOVABLE_FROM,
  MAIL_PROPOSAL_REASONS,
  type MailKind,
  type MailProposalReason,
  type MailVerifiedBy,
  nextStatus,
  type Result,
} from "@northstar/domain";
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { applicationFit, type JobFit } from "./application-fit.js";
import type { Db } from "./db.js";
import { MAY_HAVE_GONE_REASONS } from "./handoff-write.js";
import { mailClassification } from "./mail-classification-schema.js";
import { mailLinkDecision } from "./mail-link-decision-schema.js";
import { mailLink } from "./mail-link-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, company, domainEvent, job } from "./schema.js";
import {
  type TransitionError,
  type TransitionResult,
  transitionApplication,
} from "./transition-application.js";

// Emails that move an application's status (NS-321, INB-004, INB-011). The step in
// `packages/funnel` decides with `mailStatusChange`; this file reads what it decides from and
// writes the outcome. Each email is handled once, by its own keys: the move (by itself or after
// Paul confirms), the proposal, and Paul's dismissal. Ids, kinds, statuses and reason codes only:
// never a subject, sender, address or body.

const GMAIL_ID = /^[0-9a-f]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// One key per outcome. The move shares its key whether it happened by itself or by Paul's
// confirm, so an email never moves a status twice.
// The suffix of each key after `mail:<gmail id>`, spelled once for the code and the SQL below.
const KEY_SUFFIX = {
  move: ":status",
  proposal: ":status_proposed",
  dismissal: ":status_dismissed",
} as const;

export const mailStatusKeys = (gmailMessageId: string) => ({
  move: `mail:${gmailMessageId}${KEY_SUFFIX.move}`,
  proposal: `mail:${gmailMessageId}${KEY_SUFFIX.proposal}`,
  dismissal: `mail:${gmailMessageId}${KEY_SUFFIX.dismissal}`,
});

export type MailStatusCandidate = {
  gmailMessageId: string;
  applicationId: string;
  kind: MailKind;
  // "match": matchMail linked it (a tag, thread or verified sender). "other": Paul linked it from
  // the queue (NS-262), which proves nothing about the sender.
  source: "match" | "other";
  // Which domain vouched for the sender (NS-335): only `company` lets an email move a status by
  // itself. Null for no domain, a link Paul made, and a link stored before NS-335.
  verifiedBy: MailVerifiedBy;
  // Who sorted it: the rules, or the model reading the untrusted body.
  classifiedBy: "rules" | "model";
  status: ApplicationStatus;
  receivedAt: Date;
};

// How much older than `since` a late-sorted email may be (NS-428): with the funnel's 14-day
// window, mail received up to 60 days ago and sorted in the last 14 still counts.
export const LATE_SORT_EXTRA_DAYS = 46;

// Sorted emails received (or, since NS-428, sorted) since `since` that can still move their application (`movable`), that
// belong to one of the candidate's applications (matchMail's link, else Paul's), not dismissed by
// him and not handled yet (no move, proposal or dismissal under their keys). Oldest first, so several emails about one
// application are taken in the order they came. At most `limit`.
export async function readMailStatusCandidates(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  input: {
    since: Date;
    // Per kind, the statuses its email can still move an application from (MAIL_MOVABLE_FROM).
    movable: ReadonlyArray<{ kind: MailKind; from: readonly ApplicationStatus[] }>;
    limit: number;
  },
): Promise<MailStatusCandidate[]> {
  return inSpan("db.mail_status.candidates", {}, async (span) => {
    const movable = input.movable.filter((m) => m.from.length > 0);
    if (movable.length === 0) return [];
    // An email can still move its application: its kind, and a status it can move from. Emails
    // that can't (a late confirmation, a second rejection) are never read again.
    const canMove = or(
      ...movable.map((m) =>
        and(eq(mailClassification.kind, m.kind), inArray(application.status, [...m.from])),
      ),
    );
    const appId = sql<string>`coalesce(${mailLink.applicationId}, ${mailLinkDecision.applicationId})`;
    const rows = await db
      .select({
        gmailMessageId: mailLink.gmailMessageId,
        linkedApp: mailLink.applicationId,
        step: mailLink.step,
        senderVerified: mailLink.senderVerified,
        verifiedBy: mailLink.verifiedBy,
        applicationId: application.id,
        status: application.status,
        kind: mailClassification.kind,
        decidedBy: mailClassification.decidedBy,
        receivedAt: mailLink.receivedAt,
      })
      .from(mailLink)
      .innerJoin(
        mailClassification,
        and(
          eq(mailClassification.candidateId, mailLink.candidateId),
          eq(mailClassification.gmailMessageId, mailLink.gmailMessageId),
        ),
      )
      .leftJoin(
        mailLinkDecision,
        and(
          eq(mailLinkDecision.candidateId, mailLink.candidateId),
          eq(mailLinkDecision.gmailMessageId, mailLink.gmailMessageId),
        ),
      )
      .innerJoin(
        application,
        and(eq(application.candidateId, mailLink.candidateId), sql`${application.id} = ${appId}`),
      )
      .where(
        and(
          eq(mailLink.candidateId, candidateId),
          // Received in the window, or sorted in it (NS-428): mail that waited unsorted (no
          // Claude key, a worker outage) still moves its application once sorted, while mail
          // received over LATE_SORT_EXTRA_DAYS before the window never does (old news isn't a new status).
          or(
            // A still-open handoff is a live question regardless of the mail's age.
            eq(application.status, "needs_human"),
            gte(mailLink.receivedAt, input.since),
            and(
              gte(mailClassification.classifiedAt, input.since),
              gte(
                mailLink.receivedAt,
                new Date(input.since.getTime() - LATE_SORT_EXTRA_DAYS * 86_400_000),
              ),
            ),
          ),
          eq(mailClassification.outcome, "classified"),
          canMove,
          sql`${mailLinkDecision.decision} is distinct from 'dismissed'`,
          // At needs_human only while a pressed form stop that may have gone out is still open on
          // the newest submission, pressed before the email came (NS-427): otherwise the email can
          // clear nothing, and is never read again, as NS-321's rule wants.
          sql`(${application.status} <> 'needs_human' or (
            ${mailLink.senderVerified} and ${mailLink.verifiedBy} = 'company'
            and ${mailClassification.decidedBy} = 'rules'
            -- Registered tags go through the independent receipt check, even for company senders.
            and (${mailLink.step} = 'thread' or (${mailLink.step} = 'tag' and not exists (
              select 1 from mail_tag t where t.candidate_id = ${application.candidateId} and t.application_id = ${application.id}
            )))
            and exists (
            select 1 from apply_submission s
            join apply_handoff h on h.submission_id = s.id and h.stage = 'form'
            where s.candidate_id = ${mailLink.candidateId} and s.application_id = ${application.id}
              and s.id = (
                select s2.id from apply_submission s2
                where s2.candidate_id = ${mailLink.candidateId} and s2.application_id = ${application.id}
                order by s2.started_at desc, s2.id desc limit 1
              )
              and s.status = 'needs_human'
              and s.reason in (${sql.join(
                MAY_HAVE_GONE_REASONS.map((r) => sql`${r}`),
                sql`, `,
              )})
              and ${mailLink.receivedAt} > (select max(p.pressed_at) from apply_submission_press p where p.submission_id = s.id)
              and not exists (select 1 from apply_handoff_done d where d.handoff_id = h.id)
          )))`,
          // Not handled yet: none of its three keys is stored.
          sql`not exists (select 1 from ${domainEvent} where ${domainEvent.candidateId} = ${mailLink.candidateId} and ${domainEvent.idempotencyKey} in (${sql.join(
            Object.values(KEY_SUFFIX).map(
              (suffix) => sql`'mail:' || ${mailLink.gmailMessageId} || ${suffix}`,
            ),
            sql`, `,
          )}))`,
        ),
      )
      .orderBy(asc(mailLink.receivedAt), asc(mailLink.gmailMessageId))
      .limit(input.limit);
    span.setAttribute("northstar.mail_status.candidates", rows.length);
    const out: MailStatusCandidate[] = [];
    for (const r of rows) {
      if (!isMailKind(r.kind) || !isApplicationStatus(r.status)) continue;
      // matchMail's own link counts as a match only when it named the application and a step.
      const matched = r.linkedApp !== null && r.step !== null;
      out.push({
        gmailMessageId: r.gmailMessageId,
        applicationId: r.applicationId,
        kind: r.kind,
        source: matched ? "match" : "other",
        // A link Paul made is never sender-verified (NS-262), and only a known code counts.
        verifiedBy:
          matched && r.senderVerified && (r.verifiedBy === "company" || r.verifiedBy === "ats")
            ? r.verifiedBy
            : null,
        // Anything but the rules counts as the model: the stricter path for rejections and offers.
        classifiedBy: r.decidedBy === "rules" ? "rules" : "model",
        status: r.status,
        receivedAt: r.receivedAt,
      });
    }
    return out;
  });
}

// The reasons a proposal may carry: packages/domain's list (NS-335 added `sender_is_job_site`).
export type MailStatusProposalReason = MailProposalReason;

// Which of these applications have an email's open status proposal toward anything but
// `confirmed` (NS-428): a rejection, offer or interview Paul hasn't decided, which holds a
// follow-up nudge. Only proposals the Inbox would show (`readOpenStatusProposals`' own rule: a
// move that still applies from the status now), so a hold always has a card Paul can dismiss. No
// limit, unlike the Inbox's list: a proposal past any page must still hold. Read-only; ids only.
export async function readApplicationsWithOpenProposals(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Set<string>> {
  if (applicationIds.length === 0) return new Set();
  const gmailId = sql<string>`${domainEvent.payload}->>'gmailMessageId'`;
  const rows = await db
    .select({
      applicationId: application.id,
      status: application.status,
      to: sql<string | null>`${domainEvent.payload}->>'to'`,
    })
    .from(domainEvent)
    .innerJoin(
      application,
      and(
        eq(application.candidateId, domainEvent.candidateId),
        sql`${application.id}::text = ${domainEvent.payload}->>'applicationId'`,
      ),
    )
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, "mail.status_proposed"),
        inArray(application.id, [...applicationIds]),
        // The Inbox's own rule (MAIL_MOVABLE_FROM): the move still applies from the status now.
        or(
          ...MAIL_MOVABLE_FROM.filter((m) => m.from.length > 0).map((m) =>
            and(
              sql`${domainEvent.payload}->>'kind' = ${m.kind}`,
              inArray(application.status, [...m.from]),
            ),
          ),
        ),
        // Decided: a move (by itself or Paul's confirm) or Paul's dismissal is stored.
        sql`not exists (select 1 from ${domainEvent} decided where decided.candidate_id = ${domainEvent.candidateId} and decided.idempotency_key in ('mail:' || (${gmailId}) || ${KEY_SUFFIX.move}, 'mail:' || (${gmailId}) || ${KEY_SUFFIX.dismissal}))`,
      ),
    );
  const held = new Set<string>();
  for (const r of rows) {
    // A confirmation never holds a nudge: it is the company's turn either way.
    if (r.to === null || r.to === "confirmed" || !isApplicationStatus(r.to)) continue;
    if (isApplicationStatus(r.status) && stillMoves(r.status, r.to)) held.add(r.applicationId);
  }
  return held;
}

const PROPOSAL_REASONS: ReadonlySet<string> = new Set(MAIL_PROPOSAL_REASONS);
const UNIQUE_VIOLATION = "23505";

// Whether a driver error is a unique violation (node-postgres puts the SQLSTATE on the error,
// drizzle on its cause). Exported for its test, which checks PGlite's errors carry it there.
export function isUniqueViolation(error: unknown): boolean {
  const own = (error as { code?: unknown }).code;
  const cause = (error as { cause?: { code?: unknown } }).cause?.code;
  return (typeof own === "string" ? own : cause) === UNIQUE_VIOLATION;
}

// One `mail.status_proposed` event on the application: the email may move it to `to`, but
// Northstar couldn't prove it, so it waits for Paul (slice 2's Inbox group). A replay stores
// nothing new.
export async function recordMailStatusProposal(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    gmailMessageId: string;
    kind: MailKind;
    from: ApplicationStatus;
    to: ApplicationStatus;
    reason: MailStatusProposalReason;
    now?: Date;
  },
): Promise<{ ok: true; value: { recorded: boolean } } | { ok: false; error: { kind: "Invalid" } }> {
  const valid =
    UUID.test(input.applicationId) &&
    GMAIL_ID.test(input.gmailMessageId) &&
    isMailKind(input.kind) &&
    isApplicationStatus(input.from) &&
    isApplicationStatus(input.to) &&
    PROPOSAL_REASONS.has(input.reason);
  if (!valid) return { ok: false, error: { kind: "Invalid" } };
  const key = mailStatusKeys(input.gmailMessageId).proposal;
  return inSpan(
    "db.mail_status.propose",
    { "northstar.application.id": input.applicationId, "northstar.status.to": input.to },
    (span) =>
      db.transaction(async (tx) => {
        // The candidate's own application only.
        const [owned] = await tx
          .select({ id: application.id })
          .from(application)
          .where(
            and(
              eq(application.id, input.applicationId),
              eq(application.candidateId, input.candidateId),
            ),
          );
        if (!owned) return { ok: false, error: { kind: "Invalid" } } as const;
        // A move or proposal for this email already stored: nothing more.
        const keys = mailStatusKeys(input.gmailMessageId);
        const [seen] = await tx
          .select({ id: domainEvent.id })
          .from(domainEvent)
          .where(
            and(
              eq(domainEvent.candidateId, input.candidateId),
              inArray(domainEvent.idempotencyKey, [keys.move, keys.proposal, keys.dismissal]),
            ),
          );
        if (seen) return { ok: true, value: { recorded: false } } as const;
        // Another run (the command and the worker at once) may store it first; the savepoint
        // keeps this transaction usable when the insert then loses on the key.
        try {
          await tx.transaction(async (inner) => {
            await appendEvent(inner, span, {
              candidateId: input.candidateId,
              aggregate: `application:${input.applicationId}`,
              type: "mail.status_proposed",
              actor: "system",
              reason: "An email may change an application: check it in the Inbox",
              payload: {
                applicationId: input.applicationId,
                gmailMessageId: input.gmailMessageId,
                kind: input.kind,
                from: input.from,
                to: input.to,
                reasonCode: input.reason,
              },
              idempotencyKey: key,
              at: input.now ?? new Date(),
            });
          });
        } catch (error) {
          if (isUniqueViolation(error)) {
            return { ok: true, value: { recorded: false } } as const;
          }
          throw error;
        }
        return { ok: true, value: { recorded: true } } as const;
      }),
  );
}

// Moves the application because of one email, through `transitionApplication`: by `system` when
// the link and sender proved it, by `user` when Paul confirmed the proposal. Keyed per email.
export async function moveByMail(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    gmailMessageId: string;
    kind: MailKind;
    from: ApplicationStatus;
    to: ApplicationStatus;
    by: "system" | "user";
    now?: Date;
  },
): Promise<Result<TransitionResult, TransitionError>> {
  if (!GMAIL_ID.test(input.gmailMessageId) || !UUID.test(input.applicationId)) {
    return { ok: false, error: { kind: "NotFound", applicationId: input.applicationId } };
  }
  const verified = input.by === "system";
  return transitionApplication(db, {
    candidateId: input.candidateId,
    applicationId: input.applicationId as ApplicationId,
    from: input.from,
    to: input.to,
    actor: input.by,
    reason: verified
      ? "A verified email from the company moved the application"
      : "You confirmed what an email meant for the application",
    inputsSummary: `mail kind ${input.kind}`,
    links: [],
    idempotencyKey: mailStatusKeys(input.gmailMessageId).move,
    reasonCode: verified ? "mail_verified" : "mail_confirmed",
    mailKind: input.kind,
    ...(input.now ? { now: input.now } : {}),
  });
}

// Paul's confirm queue for these proposals (NS-321 slice 2).

// Proposals the Inbox lists at most.
export const MAX_OPEN_PROPOSALS = 50;

export type OpenStatusProposal = {
  fit?: JobFit;
  gmailMessageId: string;
  // The email's thread, for its "Open in Gmail" link; null when its link row can't be found.
  gmailThreadId: string | null;
  applicationId: string;
  jobTitle: string | null;
  company: string | null;
  kind: MailKind;
  // The application's status now, the one it had when the proposal was filed (different when it
  // moved on since), and the one the email points to.
  status: ApplicationStatus;
  filedStatus: ApplicationStatus;
  to: ApplicationStatus;
  reason: MailStatusProposalReason;
  proposedAt: Date;
};

// Whether an email can still move its application to `to`: not already there, and a move the
// state machine allows. A proposal that can't is left out of the queue.
const stillMoves = (status: ApplicationStatus, to: ApplicationStatus) =>
  status !== to && nextStatus(status, to).ok;

// The proposals Paul hasn't decided, newest first: no move and no dismissal under the email's
// keys, and a move the state machine still allows from the application's status now. One whose
// application moved on since stays listed (Paul sees where it stands now), so an email's news is
// never dropped while it could still apply. Read-only; ids, kinds, statuses and the job's own
// title and company only.
export async function readOpenStatusProposals(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<OpenStatusProposal[]> {
  return inSpan("db.mail_status.open_proposals", {}, async (span) => {
    const gmailId = sql<string>`${domainEvent.payload}->>'gmailMessageId'`;
    const rows = await db
      .select({
        payload: domainEvent.payload,
        proposedAt: domainEvent.occurredAt,
        status: application.status,
        fit: applicationFit,
        jobTitle: job.title,
        company: company.name,
        gmailThreadId: mailLink.gmailThreadId,
      })
      .from(domainEvent)
      .innerJoin(
        application,
        and(
          eq(application.candidateId, domainEvent.candidateId),
          sql`${application.id}::text = ${domainEvent.payload}->>'applicationId'`,
        ),
      )
      .leftJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
      .leftJoin(company, and(eq(company.id, job.companyId), eq(company.candidateId, candidateId)))
      .leftJoin(
        mailLink,
        and(
          eq(mailLink.candidateId, domainEvent.candidateId),
          eq(mailLink.gmailMessageId, gmailId),
        ),
      )
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          eq(domainEvent.type, "mail.status_proposed"),
          // The move still applies from the status now (MAIL_MOVABLE_FROM, the automatic step's own
          // table). In SQL, so the limit below counts only proposals that still apply.
          or(
            ...MAIL_MOVABLE_FROM.filter((m) => m.from.length > 0).map((m) =>
              and(
                sql`${domainEvent.payload}->>'kind' = ${m.kind}`,
                inArray(application.status, [...m.from]),
              ),
            ),
          ),
          // Decided: a move (by itself or Paul's confirm) or Paul's dismissal is stored.
          sql`not exists (select 1 from ${domainEvent} decided where decided.candidate_id = ${domainEvent.candidateId} and decided.idempotency_key in ('mail:' || (${gmailId}) || ${KEY_SUFFIX.move}, 'mail:' || (${gmailId}) || ${KEY_SUFFIX.dismissal}))`,
        ),
      )
      .orderBy(desc(domainEvent.occurredAt))
      .limit(MAX_OPEN_PROPOSALS);
    const out: OpenStatusProposal[] = [];
    for (const r of rows) {
      const p = r.payload as Record<string, unknown>;
      const { gmailMessageId, applicationId, kind, from, to, reasonCode } = p;
      // Field by field, each checked, so nothing else in a payload can reach the page.
      if (
        typeof gmailMessageId !== "string" ||
        !GMAIL_ID.test(gmailMessageId) ||
        typeof applicationId !== "string" ||
        !UUID.test(applicationId) ||
        !isMailKind(kind) ||
        typeof from !== "string" ||
        !isApplicationStatus(from) ||
        typeof to !== "string" ||
        !isApplicationStatus(to) ||
        typeof reasonCode !== "string" ||
        !PROPOSAL_REASONS.has(reasonCode) ||
        !isApplicationStatus(r.status) ||
        !stillMoves(r.status, to)
      ) {
        continue;
      }
      out.push({
        gmailMessageId,
        gmailThreadId: r.gmailThreadId,
        applicationId,
        ...(r.fit ? { fit: r.fit } : {}),
        jobTitle: r.jobTitle,
        company: r.company,
        kind,
        status: r.status,
        filedStatus: from,
        to,
        reason: reasonCode as MailStatusProposalReason,
        proposedAt: r.proposedAt,
      });
    }
    span.setAttribute("northstar.mail_status.open_proposals", out.length);
    return out;
  });
}

export type ProposalDecisionError =
  // No proposal for this email is stored for the candidate.
  | { kind: "NotFound" }
  // Paul already confirmed or dismissed it, or the email moved the status by itself.
  | { kind: "AlreadyDecided" }
  // The application moved on since, so the email's move no longer applies.
  | { kind: "NoLongerApplies" };

// Paul's Confirm (moves the application by `user`, under the email's move key) or Dismiss (one
// `mail.status_proposal_dismissed` event under its dismissal key). Both lock the application's row
// first and check the other keys under it, so one email gets one decision.
export async function decideMailStatusProposal(
  db: Db,
  input: {
    candidateId: CandidateId;
    gmailMessageId: string;
    decision: "confirm" | "dismiss";
    // The application's status Paul saw next to the email. A confirm moves only from it: if the
    // application moved since he looked, nothing moves and he sees where it stands now.
    seenStatus?: ApplicationStatus;
    now?: Date;
  },
): Promise<
  | { ok: true; value: { decision: "confirm" | "dismiss" } }
  | { ok: false; error: ProposalDecisionError }
> {
  if (!GMAIL_ID.test(input.gmailMessageId)) return { ok: false, error: { kind: "NotFound" } };
  const keys = mailStatusKeys(input.gmailMessageId);
  return inSpan(
    "db.mail_status.decide",
    { "northstar.mail_status.decision": input.decision },
    (span) =>
      db.transaction(async (tx) => {
        const [proposal] = await tx
          .select({ payload: domainEvent.payload })
          .from(domainEvent)
          .where(
            and(
              eq(domainEvent.candidateId, input.candidateId),
              eq(domainEvent.idempotencyKey, keys.proposal),
              eq(domainEvent.type, "mail.status_proposed"),
            ),
          );
        const p = (proposal?.payload ?? {}) as Record<string, unknown>;
        const { applicationId, kind, to } = p;
        if (
          typeof applicationId !== "string" ||
          !UUID.test(applicationId) ||
          !isMailKind(kind) ||
          typeof to !== "string" ||
          !isApplicationStatus(to)
        ) {
          return { ok: false, error: { kind: "NotFound" } } as const;
        }
        // The application's row lock: a confirm and a dismiss of one email can't both land.
        const [app] = await tx
          .select({ status: application.status })
          .from(application)
          .where(
            and(eq(application.id, applicationId), eq(application.candidateId, input.candidateId)),
          )
          .for("update");
        if (!app || !isApplicationStatus(app.status)) {
          return { ok: false, error: { kind: "NotFound" } } as const;
        }
        const [decided] = await tx
          .select({ id: domainEvent.id })
          .from(domainEvent)
          .where(
            and(
              eq(domainEvent.candidateId, input.candidateId),
              inArray(domainEvent.idempotencyKey, [keys.move, keys.dismissal]),
            ),
          );
        if (decided) return { ok: false, error: { kind: "AlreadyDecided" } } as const;
        span.setAttribute("northstar.application.id", applicationId);
        if (input.decision === "dismiss") {
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `application:${applicationId}`,
            type: "mail.status_proposal_dismissed",
            actor: "user",
            reason: "You said an email didn't change the application",
            payload: { applicationId, gmailMessageId: input.gmailMessageId, kind, to },
            idempotencyKey: keys.dismissal,
            at: input.now ?? new Date(),
          });
          return { ok: true, value: { decision: "dismiss" } } as const;
        }
        // Only from the status Paul saw: an application that moved on since he looked (say, to an
        // interview) is never moved by an older email's news without him seeing that first.
        if (app.status !== input.seenStatus || !stillMoves(app.status, to)) {
          return { ok: false, error: { kind: "NoLongerApplies" } } as const;
        }
        // Inside this transaction, so the move and the checks above are one unit.
        const moved = await moveByMail(tx as unknown as Db, {
          candidateId: input.candidateId,
          applicationId,
          gmailMessageId: input.gmailMessageId,
          kind,
          from: app.status,
          to,
          by: "user",
          ...(input.now ? { now: input.now } : {}),
        });
        if (!moved.ok) return { ok: false, error: { kind: "NoLongerApplies" } } as const;
        return { ok: true, value: { decision: "confirm" } } as const;
      }),
  );
}
