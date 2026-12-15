import type { CandidateId } from "@northstar/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { answerDraft } from "./answer-draft-schema.js";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { type FeedNames, readFeedNames } from "./feed-read.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { interviewDetection } from "./interview-schema.js";
import { mailLinkDecision } from "./mail-link-decision-schema.js";
import { mailLink } from "./mail-link-schema.js";
import { prepPlanRequest } from "./prep-plan-schema.js";
import { replyDraft } from "./reply-schema.js";
import { inSpan } from "./resilience-event.js";

// Who each waiting request in the Queue is for (NS-296 slice 2b): the job title and company of the
// application behind it, read at display time from the candidate's own rows. Read-only. Each kind
// reaches its application its own way:
// - an application package: its stored package names the application, in either table (a general
//   filler package, Oracle's too, is stored in its own, #794 click-through);
// - an answer: its stored draft names the application;
// - an email reply: its stored draft names the Gmail message, whose link (or Paul's own link
//   choice) names the application;
// - a prep plan: its filing names the interview, which names the application.
// Requests with none of these (or another candidate's) are absent from the map. Names go to the page
// only, never into an event, span or line (db.md); the span carries counts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function readQueueNames(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<Map<string, FeedNames>> {
  // A malformed id is never queried: Postgres would throw on a bad uuid.
  const ids = [...new Set(requestIds.filter((id) => UUID.test(id)))];
  return inSpan("approvals.names", {}, async (span) => {
    const names = new Map<string, FeedNames>();
    if (ids.length === 0) return names;
    const packages = await db
      .select({
        requestId: applicationPackage.requestId,
        applicationId: applicationPackage.applicationId,
      })
      .from(applicationPackage)
      .where(
        and(
          eq(applicationPackage.candidateId, candidateId),
          inArray(applicationPackage.requestId, ids),
        ),
      );
    const genericPackages = await db
      .select({
        requestId: genericApplicationPackage.requestId,
        applicationId: genericApplicationPackage.applicationId,
      })
      .from(genericApplicationPackage)
      .where(
        and(
          eq(genericApplicationPackage.candidateId, candidateId),
          inArray(genericApplicationPackage.requestId, ids),
        ),
      );
    const answers = await db
      .select({ requestId: answerDraft.requestId, applicationId: answerDraft.applicationId })
      .from(answerDraft)
      .where(and(eq(answerDraft.candidateId, candidateId), inArray(answerDraft.requestId, ids)));
    const replies = await db
      .select({
        requestId: replyDraft.requestId,
        // Linked by a step, else by Paul's own choice on the queued message (db.md's rule).
        applicationId: sql<
          string | null
        >`coalesce(${mailLink.applicationId}, ${mailLinkDecision.applicationId})`,
      })
      .from(replyDraft)
      .innerJoin(
        mailLink,
        and(
          eq(mailLink.candidateId, replyDraft.candidateId),
          eq(mailLink.gmailMessageId, replyDraft.gmailMessageId),
        ),
      )
      .leftJoin(
        mailLinkDecision,
        and(
          eq(mailLinkDecision.candidateId, replyDraft.candidateId),
          eq(mailLinkDecision.gmailMessageId, replyDraft.gmailMessageId),
        ),
      )
      .where(and(eq(replyDraft.candidateId, candidateId), inArray(replyDraft.requestId, ids)));
    const plans = await db
      .select({
        requestId: prepPlanRequest.requestId,
        applicationId: interviewDetection.applicationId,
      })
      .from(prepPlanRequest)
      .innerJoin(
        interviewDetection,
        and(
          eq(interviewDetection.id, prepPlanRequest.detectionId),
          eq(interviewDetection.candidateId, prepPlanRequest.candidateId),
        ),
      )
      .where(
        and(eq(prepPlanRequest.candidateId, candidateId), inArray(prepPlanRequest.requestId, ids)),
      );
    // A request has at most one row here: each request id is unique in each table and pinned to its
    // own kind, and a message has one link and one decision. So there is never a choice to make.
    const applicationOf = new Map<string, string>();
    for (const row of [...packages, ...genericPackages, ...answers, ...replies, ...plans]) {
      if (row.applicationId !== null && !applicationOf.has(row.requestId)) {
        applicationOf.set(row.requestId, row.applicationId);
      }
    }
    const byApplication = await readFeedNames(
      db,
      candidateId,
      [...new Set(applicationOf.values())].map((id) => `application:${id}`),
      true,
    );
    for (const [requestId, applicationId] of applicationOf) {
      const found = byApplication.get(`application:${applicationId}`);
      // Only names and display fit: the job key the feed's reader adds (NS-318) isn't the Queue's.
      if (found)
        names.set(requestId, {
          jobTitle: found.jobTitle,
          company: found.company,
          ...(found.fit ? { fit: found.fit } : {}),
        });
    }
    // Counts only: never a name in a span.
    span.setAttribute("northstar.approvals.asked", ids.length);
    span.setAttribute("northstar.approvals.named", names.size);
    return names;
  });
}
