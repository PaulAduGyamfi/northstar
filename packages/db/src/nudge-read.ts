import {
  type ApplicationStatus,
  type CandidateId,
  type MailKind,
  NUDGE_AFTER_KINDS,
  NUDGE_STAGES,
  type NudgeCandidate,
} from "@northstar/domain";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "./db.js";
import { readMailClassifications } from "./mail-classification-write.js";
import { mailLink } from "./mail-link-schema.js";
import { readApplicationsWithOpenProposals } from "./mail-status-write.js";
import { replyDraft } from "./reply-schema.js";
import { inSpan } from "./resilience-event.js";
import { application } from "./schema.js";

// What the follow-up nudge check needs (RPL-004, NS-237 slice 3), read-only: each of the
// candidate's applications in a nudge stage with its status, when it last moved, its newest linked
// message the company's own domain vouched for (NS-345) and whether a reply draft is already filed
// for that message. Ids and times only, never a subject, sender or body.

const NUDGE_STATUSES: ApplicationStatus[] = Object.values(NUDGE_STAGES).flat();

// How long a newer email that isn't sorted yet holds a nudge (NS-428): it may be the company's
// answer, but mail that stays unsorted (no Claude key) must not hold follow-ups for good.
export const PENDING_HOLD_DAYS = 14;

export async function readNudgeCandidates(
  db: Db,
  candidateId: CandidateId,
): Promise<NudgeCandidate[]> {
  return inSpan("db.nudge.candidates", {}, async (span) => {
    const apps = await db
      .select({ id: application.id, status: application.status, movedAt: application.updatedAt })
      .from(application)
      .where(
        and(eq(application.candidateId, candidateId), inArray(application.status, NUDGE_STATUSES)),
      );
    span.setAttribute("northstar.nudge.applications", apps.length);
    if (apps.length === 0) return [];
    // Newest first, so the first row seen per application is its newest linked message.
    const links = await db
      .select({
        applicationId: mailLink.applicationId,
        gmailMessageId: mailLink.gmailMessageId,
        threadId: mailLink.gmailThreadId,
        receivedAt: mailLink.receivedAt,
      })
      .from(mailLink)
      .where(
        and(
          eq(mailLink.candidateId, candidateId),
          isNotNull(mailLink.applicationId),
          // Only mail the company's own domain vouched for (INB-011, NS-345, the rule status moves
          // follow) counts: it is the one a nudge replies to and the one that resets the silence.
          // A tag can be written to by anyone, and a shared job-site mail domain vouches for every
          // company on it, so other mail could pick the recipient or hold nudges off. A link
          // stored before migration 0131 has no `verified_by`, so it doesn't count.
          eq(mailLink.verifiedBy, "company"),
          inArray(
            mailLink.applicationId,
            apps.map((a) => a.id),
          ),
        ),
      )
      // Two messages received in the same instant are ordered by Gmail id, only so the pick is fixed.
      .orderBy(desc(mailLink.receivedAt), desc(mailLink.gmailMessageId));
    const newest = new Map<string, (typeof links)[number]>();
    for (const l of links) {
      if (l.applicationId !== null && !newest.has(l.applicationId)) newest.set(l.applicationId, l);
    }
    const messageIds = [...newest.values()].map((l) => l.gmailMessageId);
    const filed =
      messageIds.length === 0
        ? []
        : await db
            .select({ gmailMessageId: replyDraft.gmailMessageId })
            .from(replyDraft)
            .where(
              and(
                eq(replyDraft.candidateId, candidateId),
                inArray(replyDraft.gmailMessageId, messageIds),
              ),
            );
    const filedIds = new Set(filed.map((f) => f.gmailMessageId));
    // The newest messages' stored kinds (NS-261): a review or an unclassified message has none.
    const kinds = new Map(
      (await readMailClassifications(db, candidateId, messageIds))
        .filter((c) => c.outcome === "classified")
        .map((c) => [c.gmailMessageId, c.kind]),
    );
    // What holds a nudge (NS-428): a newer linked email from any sender that may be the company's
    // answer, and an email's open proposal of anything but a confirmation (a rejection through a
    // job site's mail, say). Every linked email of these applications, by any sender.
    const allLinks = await db
      .select({
        applicationId: mailLink.applicationId,
        gmailMessageId: mailLink.gmailMessageId,
        receivedAt: mailLink.receivedAt,
      })
      .from(mailLink)
      .where(
        and(
          eq(mailLink.candidateId, candidateId),
          inArray(
            mailLink.applicationId,
            apps.map((a) => a.id),
          ),
        ),
      );
    const newer = allLinks.filter((l) => {
      const own = l.applicationId === null ? null : (newest.get(l.applicationId) ?? null);
      return own !== null && l.receivedAt > own.receivedAt;
    });
    const newerOutcomes = new Map(
      (
        await readMailClassifications(
          db,
          candidateId,
          newer.map((l) => l.gmailMessageId),
        )
      ).map((c) => [c.gmailMessageId, c]),
    );
    const recent = Date.now() - PENDING_HOLD_DAYS * 86_400_000;
    // A newer email holds when it is sorted as anything but the company's turn (a rejection, a
    // question), or not sorted yet and recent (it may be one). A newer confirmation or plain note,
    // a verification email left alone, or one sent to review never holds a nudge for good.
    const holding = new Set(
      newer
        .filter((l) => {
          const c = newerOutcomes.get(l.gmailMessageId);
          if (c === undefined) return l.receivedAt.getTime() >= recent;
          return c.outcome === "classified" && !NUDGE_AFTER_KINDS.includes(c.kind as MailKind);
        })
        .map((l) => l.applicationId),
    );
    const proposing = await readApplicationsWithOpenProposals(
      db,
      candidateId,
      apps.map((a) => a.id),
    );
    const heldBy = (applicationId: string) => {
      if (proposing.has(applicationId)) return "open_proposal" as const;
      if (holding.has(applicationId)) return "newer_mail" as const;
      return null;
    };
    return apps.map((a) => {
      const mail = newest.get(a.id) ?? null;
      return {
        applicationId: a.id,
        status: a.status as ApplicationStatus,
        lastMoveAt: a.movedAt,
        lastMail:
          mail === null
            ? null
            : {
                gmailMessageId: mail.gmailMessageId,
                threadId: mail.threadId,
                receivedAt: mail.receivedAt,
                // The stored classification (NS-261), or null until the message is classified.
                kind: kinds.get(mail.gmailMessageId) ?? null,
              },
        replyFiled: mail !== null && filedIds.has(mail.gmailMessageId),
        heldBy: heldBy(a.id),
      };
    });
  });
}
