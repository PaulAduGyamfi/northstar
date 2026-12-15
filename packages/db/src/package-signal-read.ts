import type { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { packageSignalCursor } from "./package-signal-schema.js";

// The Gate's settled outcomes for application packages, for the worker's signal relay (NS-213
// slice 2, #195 item 2): each package round's submission workflow waits for `approval` or
// `withdrawn`. IDs and hashes only (never the package); the cursor is mutable scheduling state.
//
// Only outcomes that have taken effect, by the Gate's own clock (northstar_gate_now(), the one
// that stamps effective_at): a run keeps the first decision it gets, so an approval relayed inside
// its undo window and then undone would end the round as not_approved, and that round's workflow
// id could never run again.

// How far back a settled outcome is relayed again. Re-reading is what makes a missed pass (or a
// worker that was down) harmless. The cursor wraps so failed/late-started runs are revisited.
// A newest, never-attempted package still awaiting approval is retained beyond this window.
export const RELAY_WINDOW_DAYS = 7;
// At most this many rounds a pass; durable UUID pagination rotates through the window.
export const RELAY_LIMIT = 200;

export type PackageSignal =
  | { kind: "approval"; applicationId: string; packageSha256: string; decisionId: string }
  // Withdrawn, or Paul's rejection took effect: the round's run ends instead of waiting.
  | { kind: "withdrawn"; applicationId: string; packageSha256: string };

type Row = {
  request_id: string;
  application_id: string;
  content_sha256: string;
  decision_id: string | null;
  effective_at: Date | string | null;
  decision: string | null;
  withdrawn: boolean;
};

// The same bounded page for the relay and its read-only preview. Only the relay advances the
// cursor. When the current page ends, the next pass wraps to the first page.
async function nextPage(db: Db, candidateId: CandidateId, cursor: string | null): Promise<Row[]> {
  const readPage = async (after: string | null) =>
    (await db.execute(sql`
    select p.request_id, p.application_id, p.content_sha256, d.id as decision_id, d.decision, d.effective_at,
           w.withdrawn_at is not null as withdrawn
    -- Both package tables (NS-316 slice 8c): a general filler round waits for its decision too.
    from (
      select id, application_id, content_sha256, request_id, candidate_id, created_at
      from application_package where candidate_id = ${candidateId}
      union all
      select id, application_id, content_sha256, request_id, candidate_id, created_at
      from generic_application_package where candidate_id = ${candidateId}
    ) p
    join approval_request r
      on r.id = p.request_id and r.candidate_id = p.candidate_id
     and r.kind = 'application_package'
    -- The live decision that has taken effect: not undone, past its undo window.
    left join lateral (
      select d.id, d.decision, d.effective_at
      from approval_decision d
      where d.request_id = r.id and d.candidate_id = r.candidate_id
        and d.effective_at <= northstar_gate_now()
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.effective_at desc
      limit 1
    ) d on true
    left join lateral (
      select min(w.withdrawn_at) as withdrawn_at
      from approval_withdrawal w
      where w.request_id = r.id and w.candidate_id = r.candidate_id
    ) w on true
    where p.candidate_id = ${candidateId}
      and greatest(w.withdrawn_at, d.effective_at) is not null
      and (
        greatest(w.withdrawn_at, d.effective_at)
          > northstar_gate_now() - make_interval(days => ${RELAY_WINDOW_DAYS})
        or (
          -- Long outages must not expire a never-attempted active round (NS-439).
          exists (select 1 from application a where a.id = p.application_id
            and a.candidate_id = p.candidate_id and a.status = 'awaiting_approval')
          and not exists (select 1 from apply_submission s
            where s.application_id = p.application_id and s.candidate_id = p.candidate_id)
          and not exists (
            select 1 from (
              select id, application_id, candidate_id, created_at from application_package
              union all
              select id, application_id, candidate_id, created_at from generic_application_package
            ) newer
            where newer.application_id = p.application_id and newer.candidate_id = p.candidate_id
              and (newer.created_at, newer.id) > (p.created_at, p.id)
          )
        )
      )
      and (${after}::uuid is null or p.request_id > ${after}::uuid)
    order by p.request_id
    limit ${RELAY_LIMIT}
  `)) as unknown as { rows: Row[] };
  const page = await readPage(cursor);
  return page.rows.length === 0 ? (await readPage(null)).rows : page.rows;
}

// Estimate only a first pickup. Once a pass could have delivered the decision, the workflow
// may be in the browser pool or on a private retry timer and another relay is not its ETA.
export async function upcomingApprovals(db: Db, candidateId: CandidateId, lastPass: Date) {
  const [cursor] = await db
    .select({ after: packageSignalCursor.lastRequestId })
    .from(packageSignalCursor)
    .where(eq(packageSignalCursor.candidateId, candidateId));
  const rows = await nextPage(db, candidateId, cursor?.after ?? null);
  return new Set(
    rows
      .filter(
        (r) =>
          !r.withdrawn &&
          r.decision === "approved" &&
          r.effective_at !== null &&
          new Date(r.effective_at) > lastPass,
      )
      .map((r) => r.application_id),
  );
}

export async function readPackageSignals(
  db: Db,
  candidateId: CandidateId,
): Promise<PackageSignal[]> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`insert into package_signal_cursor (candidate_id) values (${candidateId}) on conflict do nothing`,
    );
    const cursor = (await tx.execute(
      sql`select last_request_id from package_signal_cursor where candidate_id = ${candidateId} for update`,
    )) as unknown as { rows: { last_request_id: string | null }[] };
    const rows = await nextPage(tx, candidateId, cursor.rows[0]?.last_request_id ?? null);
    const last = rows.at(-1)?.request_id ?? null;
    await tx.execute(
      sql`update package_signal_cursor set last_request_id = ${last} where candidate_id = ${candidateId}`,
    );
    return rows.map((row): PackageSignal => {
      const round = { applicationId: row.application_id, packageSha256: row.content_sha256 };
      // Withdrawn first: a closed request is never relayed as approved.
      if (row.withdrawn === true || row.decision === "rejected")
        return { kind: "withdrawn", ...round };
      if (row.decision === "approved" && row.decision_id !== null) {
        return { kind: "approval", ...round, decisionId: row.decision_id };
      }
      throw new Error(`unexpected approval decision: ${String(row.decision)}`);
    });
  });
}
