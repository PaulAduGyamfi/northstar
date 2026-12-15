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
import { CLOSED_FOR_DUPLICATES } from "./duplicate-hold-read.js";
import { isPostingClosed, openPackageRequestIds } from "./liveness-write.js";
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

// A removal's key, per round: Paul may remove a job, put it back (NS-417) and remove it again.
// Round 0 keeps NS-405's key, so a removal stored before the undo still replays.
export const removeKey = (applicationId: string, round = 0): string =>
  round === 0
    ? `application:${applicationId}:removed_by_you`
    : `application:${applicationId}:removed_by_you:${round}`;

// The n-th put-back's key (from 1): it undoes the removal of round n - 1.
export const putBackKey = (applicationId: string, n: number): string =>
  `application:${applicationId}:put_back:${n}`;

// How many times Paul put this application back: the round of its next removal.
async function putBacks(
  db: Pick<Db, "execute">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<number> {
  const result = (await db.execute(sql`
    select count(*)::int as n from domain_event
    where candidate_id = ${candidateId}
      and aggregate = ${`application:${applicationId}`}
      -- The id was checked as a uuid, so it holds no LIKE wildcard but '-'.
      and idempotency_key like ${`application:${applicationId}:put_back:%`}
  `)) as unknown as { rows: { n: number }[] };
  return result.rows[0]?.n ?? 0;
}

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

// Whether the event with this key is stored (a second click).
async function stored(db: Db, candidateId: CandidateId, key: string): Promise<boolean> {
  const [row] = await db
    .select({ id: domainEvent.id })
    .from(domainEvent)
    .where(and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.idempotencyKey, key)));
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
    const round = await putBacks(db, candidateId, applicationId);
    if (
      status === "withdrawn" &&
      (await stored(db, candidateId, removeKey(applicationId, round)))
    ) {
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
        idempotencyKey: removeKey(applicationId, round),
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
    const { closed: requestsClosed, notClosed } = await closeRequests(
      db,
      candidateId,
      applicationId,
    );
    span.setAttribute("northstar.queue.requests_closed", requestsClosed);
    span.setAttribute("northstar.queue.requests_not_closed", notClosed);
    return ok({ replayed, requestsClosed });
  });
}

// Close what a removed application can never use, approved ones too. A request already rejected
// or withdrawn is refused by the Gate and left as it is; anything else the Gate refuses is counted
// in `notClosed`, and a throw reaches the caller (a second click closes the rest).
async function closeRequests(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ closed: number; notClosed: number }> {
  let closed = 0;
  let notClosed = 0;
  for (const requestId of await requestsToClose(db, candidateId, applicationId)) {
    const w = await withdrawApproval(db, { candidateId, requestId, by: "user" });
    if (w.ok) closed++;
    else if (w.error.kind !== "AlreadyClosed") notClosed++;
  }
  return { closed, notClosed };
}

// Paul's "Put it back" (NS-417, #993): a job he removed from his queue goes back as `queued`, by
// `user` (reason code `put_back`), only while its newest status move is that removal of his. Its
// package requests stay closed, so Northstar prepares it again from the start. A second click
// finds it already back and answers `replayed`.
//
// The removal closes its requests after its move, so a removal that stopped between the two (a
// crash, a refused close) could leave a package waiting or approved. Back in the queue, its run
// could then send that package. So before the move every such request is closed again, and while
// one can't be the put-back is refused (`StillClosing`). Nothing new can be filed meanwhile: the
// Gate refuses a withdrawn application's filings under its row lock.
export type PutBackRefusal =
  | { kind: "LinkedApplication" }
  | { kind: "NotFound" }
  // It wasn't removed by Paul, or something else happened to it since.
  | { kind: "NotRemoved" }
  // A request of the removed application couldn't be closed: never put back over a live one.
  | { kind: "StillClosing" }
  // Its posting closed since: back in the queue it would only be prepared and withdrawn again.
  | { kind: "PostingClosed" };

export async function putBackInQueue(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Result<{ replayed: boolean }, PutBackRefusal>> {
  return inSpan("db.queue.put_back", {}, async () => {
    if (!UUID.test(applicationId)) return err({ kind: "NotFound" });
    const status = await statusOf(db, candidateId, applicationId);
    if (status === null) return err({ kind: "NotFound" });
    const done = await putBacks(db, candidateId, applicationId);
    if (status !== "withdrawn") {
      // A second click after the first put it back: nothing more to do.
      if (done > 0 && IN_QUEUE.includes(status)) return ok({ replayed: true });
      return err({ kind: "NotRemoved" });
    }
    if (await isPostingClosed(db, candidateId, applicationId))
      return err({ kind: "PostingClosed" });
    if ((await closeRequests(db, candidateId, applicationId)).notClosed > 0) {
      return err({ kind: "StillClosing" });
    }
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "withdrawn",
      to: "queued",
      // Only Paul's signed-in path calls this: the move is his.
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "put_back",
      idempotencyKey: putBackKey(applicationId, done + 1),
    });
    if (moved.ok) return ok({ replayed: moved.value.replayed });
    if (moved.error.kind === "LinkedApplication") return err(moved.error);
    // Closed some other way, or it moved meanwhile.
    if (moved.error.kind === "NotPutBack" || moved.error.kind === "StaleStatus") {
      return err({ kind: "NotRemoved" });
    }
    throw new Error(`putting an application back in the queue was refused: ${moved.error.kind}`);
  });
}

// Which of these applications Paul may put back now (NS-417): still withdrawn, the newest status
// move is his own `removed_by_you` removal (the rule `transitionApplication` checks again), and its
// posting is open with no linked role already active. Ids only.
export async function readPutBackable(
  db: Pick<Db, "execute" | "select">,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Set<string>> {
  const ids = applicationIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return new Set();
  const result = (await db.execute(sql`
    select a.id::text as id
    from application a
    where a.candidate_id = ${candidateId}
      and a.status = 'withdrawn'
      and not exists (
        select 1 from job_duplicate_suggestion p
        join job_duplicate_confirmation c on c.suggestion_id = p.id
        join application twin on twin.job_id in (p.job_a, p.job_b)
        where p.candidate_id = a.candidate_id and twin.candidate_id = a.candidate_id
          and a.job_id in (p.job_a, p.job_b) and twin.job_id <> a.job_id
          and twin.status not in (${sql.join(
            CLOSED_FOR_DUPLICATES.map((status) => sql`${status}`),
            sql`, `,
          )})
      )
      and a.id::text in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      and (
        select e.actor = 'user' and e.payload ->> 'reasonCode' = 'removed_by_you'
        from domain_event e
        where e.candidate_id = a.candidate_id
          and e.aggregate = 'application:' || a.id::text
          and e.type like 'application.%'
          and e.payload ? 'to'
        order by e.position desc limit 1
      )
  `)) as unknown as { rows: { id: string }[] };
  const open: string[] = [];
  for (const { id } of result.rows) {
    if (!(await isPostingClosed(db, candidateId, id))) open.push(id);
  }
  return new Set(open);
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
