import { BY_HAND_REASON, type CandidateId, NO_FIX_QUESTION_REASONS } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// Was an application ever offered the way out to apply on the job site himself (#794)? That is
// a site Paul applies to himself (`apply_by_hand`, NS-393) or a form question Northstar couldn't
// fix (`NO_FIX_QUESTION_REASONS`). Either one's page showed the job site and "I applied", and he
// may have applied there without pressing it. A later round of the same application could then
// send it a second time, so no rule may approve one: it waits for Paul, and To approve warns him.
// Read from the application's own `package.needs_human` events, which keep the reason codes. Any
// shape of `reasons` is read (an object's keys, an array's strings), so a changed payload can only
// make this stricter, never let a round through.
// Read-only; no table, no migration.

export const BY_HAND_OFFER_CODES: readonly string[] = [BY_HAND_REASON, ...NO_FIX_QUESTION_REASONS];

// Anything with `execute`: the Db or a transaction in it.
type Runner = Pick<Db, "execute">;

// The given applications of the candidate whose package step ever stopped with one of those codes.
async function offeredAmong(
  db: Runner,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Set<string>> {
  if (applicationIds.length === 0) return new Set();
  const aggregates = applicationIds.map((id) => `application:${id}`);
  const codes = sql.join(
    BY_HAND_OFFER_CODES.map((code) => sql`${code}`),
    sql`, `,
  );
  const ids = sql.join(
    aggregates.map((a) => sql`${a}`),
    sql`, `,
  );
  const result = (await db.execute(sql`
    select distinct aggregate
    from domain_event
    where candidate_id = ${candidateId}
      and type = 'package.needs_human'
      and aggregate in (${ids})
      and jsonb_exists_any(payload->'reasons', array[${codes}]::text[])
  `)) as unknown as { rows: { aggregate: string }[] };
  return new Set(result.rows.map((r) => r.aggregate.slice("application:".length)));
}

// For the Gate, inside its filing transaction.
export async function applicationOfferedByHand(
  db: Runner,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  return (await offeredAmong(db, candidateId, [applicationId])).has(applicationId);
}

// Which of the given waiting package requests belong to such an application, for To approve's
// card. Both stored package kinds count.
export async function packagesOfferedByHand(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const ids = sql.join(
    requestIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const result = (await db.execute(sql`
    select request_id, application_id from application_package
      where candidate_id = ${candidateId} and request_id in (${ids})
    union all
    select request_id, application_id from generic_application_package
      where candidate_id = ${candidateId} and request_id in (${ids})
  `)) as unknown as { rows: { request_id: string; application_id: string }[] };
  const offered = await offeredAmong(db, candidateId, [
    ...new Set(result.rows.map((r) => r.application_id)),
  ]);
  return result.rows.filter((r) => offered.has(r.application_id)).map((r) => r.request_id);
}
