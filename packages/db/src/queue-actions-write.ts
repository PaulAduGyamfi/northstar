import { randomUUID } from "node:crypto";
import {
  ApplicationId,
  type ApplicationStatus,
  type CandidateId,
  err,
  IN_QUEUE,
  ok,
  type Result,
} from "@northstar/domain";
import { type AnyColumn, and, desc, eq, inArray, sql } from "drizzle-orm";
import { answerDraft } from "./answer-draft-schema.js";
import { withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { openPackageRequestIds } from "./liveness-write.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";
import { transitionApplication } from "./transition-application.js";

// Paul's queue actions (NS-405 slice 2; Paul: "remove it from the queue, or kind of just say I
// like it and keep it in the queue"). Only on an application that hasn't gone out: queued, being
// prepared, or waiting for his OK.
//
// Remove moves it to withdrawn by `user` (reason code `removed_by_you`) through
// transitionApplication, then closes its open approval requests through the Gate's own write
// path, so nothing waiting for it can be approved or sent. The queueing rule never takes that job
// again: a job has at most one application (`application_one_per_job`), and this one stays.
//
// Keep is a star: one `queue.kept` (or `queue.unkept`) event by `user` on the application, the
// newest current, with no table. The starter prepares starred applications first
// (`readPipelineWork`).

// The statuses still in the queue live in packages/domain, so the web app's copy is checked.
export { IN_QUEUE };

export type QueueActionRefusal =
  | { kind: "NotFound" }
  // It went out, closed, or stopped for Paul's hands since the page was drawn.
  | { kind: "NotInQueue" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The one key for a removal: withdrawn is final, so one per application.
export const removeKey = (applicationId: string): string =>
  `application:${applicationId}:removed_by_you`;

async function statusOf(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<ApplicationStatus | null> {
  const [row] = await db
    .select({ status: application.status })
    .from(application)
    .where(and(eq(application.candidateId, candidateId), eq(application.id, applicationId)));
  return row ? (row.status as ApplicationStatus) : null;
}

// Whether Paul's removal of this application is already stored (a second click).
async function removedBefore(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: domainEvent.id })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.idempotencyKey, removeKey(applicationId)),
      ),
    );
  return row !== undefined;
}

// The application's open requests to close: its package rounds' requests (as the posting-closed
// sweep finds them, NS-239) and its own answers to this job's questions (NS-374 item 10, kind
// `this_application`, never reused). Answers to known questions stay: they are banked for later
// applications. A request already decided or closed is refused by the Gate and skipped.
async function requestsToClose(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<string[]> {
  const packages = await openPackageRequestIds(db, candidateId, [`application:${applicationId}`]);
  const answers = await db
    .select({ requestId: answerDraft.requestId })
    .from(answerDraft)
    .where(
      and(
        eq(answerDraft.candidateId, candidateId),
        eq(answerDraft.applicationId, applicationId),
        eq(answerDraft.kind, "this_application"),
      ),
    );
  return [...new Set([...packages, ...answers.map((a) => a.requestId)])];
}

export async function removeFromQueue(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Result<{ replayed: boolean; requestsClosed: number }, QueueActionRefusal>> {
  return inSpan("db.queue.remove", {}, async (span) => {
    if (!UUID.test(applicationId)) return err({ kind: "NotFound" });
    const status = await statusOf(db, candidateId, applicationId);
    if (status === null) return err({ kind: "NotFound" });
    let replayed = false;
    if (status === "withdrawn" && (await removedBefore(db, candidateId, applicationId))) {
      // A second click: the move stands; the requests are closed again below, in case the first
      // call stopped between the two steps.
      replayed = true;
    } else {
      if (!IN_QUEUE.includes(status)) return err({ kind: "NotInQueue" });
      const moved = await transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(applicationId),
        from: status,
        to: "withdrawn",
        // Only Paul's signed-in path calls this: the move is his.
        actor: "user",
        reason: "",
        inputsSummary: "",
        links: [],
        reasonCode: "removed_by_you",
        idempotencyKey: removeKey(applicationId),
      });
      if (!moved.ok) {
        // It moved on (a run started sending it) between the read and the move.
        if (moved.error.kind === "StaleStatus" || moved.error.kind === "IllegalTransition") {
          return err({ kind: "NotInQueue" });
        }
        throw new Error(`removing an application from the queue was refused: ${moved.error.kind}`);
      }
      replayed = moved.value.replayed;
    }
    // Close what it can never use now, approved ones too. A request already rejected or withdrawn
    // is refused by the Gate and left as it is; a throw reaches the caller, which says it didn't
    // finish, and a second click closes the rest.
    let requestsClosed = 0;
    let notClosed = 0;
    for (const requestId of await requestsToClose(db, candidateId, applicationId)) {
      const w = await withdrawApproval(db, { candidateId, requestId, by: "user" });
      if (w.ok) requestsClosed++;
      // Already rejected or withdrawn: nothing left to close. Anything else is counted.
      else if (w.error.kind !== "AlreadyClosed") notClosed++;
    }
    span.setAttribute("northstar.queue.requests_closed", requestsClosed);
    span.setAttribute("northstar.queue.requests_not_closed", notClosed);
    return ok({ replayed, requestsClosed });
  });
}

// Whether each of these applications is starred: its newest `queue.kept` / `queue.unkept` event
// is a `queue.kept`. Ids only.
export async function readKept(
  db: Pick<Db, "selectDistinctOn">,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Set<string>> {
  if (applicationIds.length === 0) return new Set();
  const rows = await db
    .selectDistinctOn([domainEvent.aggregate], {
      aggregate: domainEvent.aggregate,
      type: domainEvent.type,
    })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        inArray(
          domainEvent.aggregate,
          applicationIds.map((id) => `application:${id}`),
        ),
        inArray(domainEvent.type, ["queue.kept", "queue.unkept"]),
      ),
    )
    .orderBy(domainEvent.aggregate, desc(domainEvent.position));
  return new Set(
    rows
      .filter((r) => r.type === "queue.kept")
      .map((r) => r.aggregate.slice("application:".length)),
  );
}

// The SQL test the starter orders by (true first): this application's newest star event is
// `queue.kept`. Its columns name the application row in the caller's query.
export const isKept = (candidateIdColumn: AnyColumn, applicationIdColumn: AnyColumn) =>
  sql<boolean>`coalesce((select e.type = 'queue.kept' from domain_event e
    where e.candidate_id = ${candidateIdColumn}
      and e.aggregate = 'application:' || ${applicationIdColumn}::text
      and e.type in ('queue.kept', 'queue.unkept')
    order by e.position desc limit 1), false)`;

// Star or unstar an application in the queue. The same state again stores nothing.
export async function setKept(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
  kept: boolean,
  now: Date = new Date(),
): Promise<Result<{ changed: boolean }, QueueActionRefusal>> {
  return inSpan("db.queue.keep", { "northstar.queue.kept": kept }, async (span) => {
    if (!UUID.test(applicationId)) return err({ kind: "NotFound" });
    return db.transaction(async (tx) => {
      // The application's row lock, so two clicks at once store one change.
      const [row] = await tx
        .select({ status: application.status })
        .from(application)
        .where(and(eq(application.candidateId, candidateId), eq(application.id, applicationId)))
        .for("update");
      if (!row) return err({ kind: "NotFound" });
      if (!IN_QUEUE.includes(row.status as ApplicationStatus)) return err({ kind: "NotInQueue" });
      const starredNow = (await readKept(tx, candidateId, [applicationId])).has(applicationId);
      if (starredNow === kept) return ok({ changed: false });
      await appendEvent(tx, span, {
        candidateId,
        aggregate: `application:${applicationId}`,
        type: kept ? "queue.kept" : "queue.unkept",
        actor: "user",
        // The feed's template words it (packages/domain feed.ts); ids only in the payload.
        reason: kept ? "You starred a job in your queue" : "You took the star off a job",
        payload: { applicationId },
        // Each press is its own change: a star can come and go.
        idempotencyKey: `application:${applicationId}:${kept ? "kept" : "unkept"}:${randomUUID()}`,
        at: now,
      });
      return ok({ changed: true });
    });
  });
}
