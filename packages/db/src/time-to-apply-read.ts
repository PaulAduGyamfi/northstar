import type { Approver, CandidateId, TimeToApplyRow } from "@northstar/domain";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { inSpan } from "./resilience-event.js";
import { application, domainEvent, job } from "./schema.js";

// The time-to-apply chain's inputs (NS-568, SRC-014) for `timeToApplySummary` in
// packages/domain: one candidate's applications created since a time. Read-only, derived from
// what is stored (no table of its own). Each row is times, a flag and who approved: never an id,
// title, company or URL, so nothing personal leaves it.

// A ceiling on applications read at once, as readApplicationHistories has.
const MAX_ROWS = 5000;
// The moves the chain reads (the query's own filter names them).
type ChainMove = "package_ready" | "submitted";

export async function readTimeToApplyRows(
  db: Db,
  candidateId: CandidateId,
  since: Date,
): Promise<TimeToApplyRow[]> {
  return inSpan("db.pipeline.time_to_apply", {}, async (span) => {
    const apps = await db
      .select({
        id: application.id,
        postedAt: job.postedAt,
        detectedAt: job.firstSeenAt,
      })
      .from(application)
      .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
      .where(and(eq(application.candidateId, candidateId), gte(application.createdAt, since)))
      .orderBy(desc(application.createdAt), desc(application.id))
      .limit(MAX_ROWS);
    const ids = new Set(apps.map((a) => a.id));

    // Status moves carry `to` in their payload; `application.created` at `submitted` (Paul's "I
    // applied outside Northstar") does too. Oldest first by the log's own order.
    const moves = await db
      .select({
        aggregate: domainEvent.aggregate,
        to: sql<string>`${domainEvent.payload}->>'to'`,
        at: domainEvent.occurredAt,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          sql`${domainEvent.aggregate} like 'application:%'`,
          sql`${domainEvent.type} like 'application.%'`,
          sql`${domainEvent.payload}->>'to' in ('package_ready', 'submitted')`,
          gte(domainEvent.occurredAt, since),
        ),
      )
      .orderBy(asc(domainEvent.position));
    const movesOf = new Map<string, TimeToApplyRow["moves"]>();
    for (const m of moves) {
      const id = m.aggregate.slice("application:".length);
      if (!ids.has(id)) continue;
      const list = movesOf.get(id) ?? [];
      list.push({ to: m.to as ChainMove, at: m.at });
      movesOf.set(id, list);
    }

    // Approvals of the application's package requests, either table, not undone. `decided_at`
    // is the tap; the undo window after it isn't Paul's wait. A later withdrawal (the gateway's
    // content change) doesn't unmake the tap, so it still counts.
    const result = (await db.execute(sql`
      with stored as (
        select application_id, request_id, candidate_id
        from application_package where candidate_id = ${candidateId}
        union all
        select application_id, request_id, candidate_id
        from generic_application_package where candidate_id = ${candidateId}
      )
      select distinct p.application_id as "applicationId", d.decided_at as "at",
        d.decided_by as "decidedBy", d.id as "decisionId"
      from stored p
      join approval_decision d on d.request_id = p.request_id and d.candidate_id = p.candidate_id
      where d.decision = 'approved'
        and d.decided_at >= ${since}
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by "at", "decisionId"
    `)) as unknown as {
      rows: { applicationId: string; at: Date | string; decidedBy: string }[];
    };
    const approvalsOf = new Map<string, TimeToApplyRow["approvals"]>();
    for (const r of result.rows) {
      if (!ids.has(r.applicationId)) continue;
      const list = approvalsOf.get(r.applicationId) ?? [];
      // A rule's decision is `policy`, Paul's own `user` (a CHECK allows only these two).
      const by: Approver = r.decidedBy === "user" ? "paul" : "rule";
      list.push({ at: new Date(r.at), by });
      approvalsOf.set(r.applicationId, list);
    }

    // Which applications' newest package waits for a decision now: at `awaiting_approval`, its
    // newest stored package (either table) has a request with no live decision (one not undone)
    // and no withdrawal, as the Queue's pending rule reads it. A rejected or withdrawn round isn't
    // waiting; a new round after an earlier approval is.
    const pending = (await db.execute(sql`
      with stored as (
        select application_id, request_id, candidate_id, created_at, id
        from application_package where candidate_id = ${candidateId}
        union all
        select application_id, request_id, candidate_id, created_at, id
        from generic_application_package where candidate_id = ${candidateId}
      ),
      newest as (
        select distinct on (p.application_id) p.application_id, p.request_id, p.candidate_id
        from stored p
        join application a on a.id = p.application_id and a.candidate_id = p.candidate_id
        where a.status = 'awaiting_approval'
        order by p.application_id, p.created_at desc, p.id desc
      )
      select n.application_id as "applicationId"
      from newest n
      where not exists (
          select 1 from approval_withdrawal w
          where w.request_id = n.request_id and w.candidate_id = n.candidate_id)
        and not exists (
          select 1 from approval_decision d
          where d.request_id = n.request_id and d.candidate_id = n.candidate_id
            and not exists (select 1 from approval_undo u where u.decision_id = d.id))
    `)) as unknown as { rows: { applicationId: string }[] };
    const waiting = new Set(pending.rows.map((r) => r.applicationId));

    span.setAttribute("northstar.pipeline.time_to_apply_rows", apps.length);
    // Oldest first, as the other readers give them; the order doesn't change the summary.
    return apps.reverse().map((a) => ({
      postedAt: a.postedAt,
      detectedAt: a.detectedAt,
      moves: movesOf.get(a.id) ?? [],
      approvals: approvalsOf.get(a.id) ?? [],
      waiting: waiting.has(a.id),
    }));
  });
}
