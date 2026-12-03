import {
  type ApplicationId,
  type ApplicationStatus,
  type CandidateId,
  isApplicationStatus,
  isMailKind,
  type MailKind,
  type Result,
} from "@northstar/domain";
import { and, asc, eq, gte, inArray, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { mailClassification } from "./mail-classification-schema.js";
import { mailLinkDecision } from "./mail-link-decision-schema.js";
import { mailLink } from "./mail-link-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";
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
  senderVerified: boolean;
  // Who sorted it: the rules, or the model reading the untrusted body.
  classifiedBy: "rules" | "model";
  status: ApplicationStatus;
  receivedAt: Date;
};

// Sorted emails received since `since` that can still move their application (`movable`), that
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
          gte(mailLink.receivedAt, input.since),
          eq(mailClassification.outcome, "classified"),
          canMove,
          sql`${mailLinkDecision.decision} is distinct from 'dismissed'`,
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
        // A link Paul made is never sender-verified (NS-262).
        senderVerified: matched && r.senderVerified,
        // Anything but the rules counts as the model: the stricter path for rejections and offers.
        classifiedBy: r.decidedBy === "rules" ? "rules" : "model",
        status: r.status,
        receivedAt: r.receivedAt,
      });
    }
    return out;
  });
}

export type MailStatusProposalReason =
  | "link_not_deterministic"
  | "sender_not_verified"
  | "model_classified";

const PROPOSAL_REASONS: ReadonlySet<string> = new Set([
  "link_not_deterministic",
  "sender_not_verified",
  "model_classified",
]);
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
