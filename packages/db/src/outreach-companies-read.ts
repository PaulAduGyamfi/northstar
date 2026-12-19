import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// The applications Paul reached out about (NS-538 slice 4c-2, DX-013), for search diagnostics'
// `outreach` channel: one of his applications with a person he picked whose note went into his
// Gmail drafts (a draft record for Paul's approval of it), or about whom he recorded what came of
// it. A draft is not a sent email (Gmail drafts never send), but counting only recorded outcomes
// would miss every note with no answer. Forget deletes the person, and with them this record.
// Read-only. Company names and job titles stay in the API, which counts records by them; never in
// an event, span or log.
export type ReachedOut = { company: string; role: string | null; startedAt: Date };

export async function readOutreachCompanies(
  db: Db,
  candidateId: CandidateId,
): Promise<ReachedOut[]> {
  const result = (await db.execute(sql`
    select distinct a.id, c.name, j.title, a.created_at
    from outreach_target t
    join application a on a.id = t.application_id and a.candidate_id = t.candidate_id
    join job j on j.id = a.job_id and j.candidate_id = t.candidate_id
    join company c on c.id = j.company_id and c.candidate_id = t.candidate_id
    where t.candidate_id = ${candidateId}
      and (
        exists (
          select 1
          from outreach_draft od
          join approval_decision d
            on d.request_id = od.request_id and d.candidate_id = od.candidate_id
          join reply_draft_record rr
            on rr.decision_id = d.id and rr.candidate_id = od.candidate_id
          where od.target_id = t.id and od.candidate_id = t.candidate_id
        )
        or exists (
          select 1 from domain_event e
          where e.candidate_id = t.candidate_id
            and e.type = 'outreach.outcome'
            and e.payload->>'targetId' = t.id::text
        )
      )
    order by a.created_at, a.id
  `)) as unknown as {
    rows: { id: string; name: string; title: string | null; created_at: string | Date }[];
  };
  return result.rows.map((r) => ({
    company: r.name,
    role: r.title,
    startedAt: new Date(r.created_at),
  }));
}
