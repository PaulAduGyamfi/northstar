import { type CandidateId, REWORDED_RESUME_KEY } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// Does a package's resume PDF come from a tailored version Claude reworded (NS-187)? Such a
// version carries `rewordedFrom` in its stored resume (packages/profile, tailor/run.ts: the hash of
// the deterministic page it came from). Only versions of the application's own job are read, and
// any version naming that PDF counts, so a PDF shared by a plain and a reworded version waits for
// Paul. Read-only, for the Gate inside its filing transaction (#794); no table, no migration.

// Anything with `execute`: the Db or a transaction in it.
type Runner = Pick<Db, "execute">;

export async function resumeIsReworded(
  db: Runner,
  candidateId: CandidateId,
  applicationId: string,
  pdfSha256: string,
): Promise<boolean> {
  const result = (await db.execute(sql`
    select 1
    from tailored_resume t
    join application a on a.job_id = t.job_id and a.candidate_id = t.candidate_id
    where a.id = ${applicationId}
      and a.candidate_id = ${candidateId}
      and t.pdf_sha256 = ${pdfSha256}
      and jsonb_exists(t.resume, ${REWORDED_RESUME_KEY})
    limit 1
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Which of these waiting package requests send a resume Claude reworded (NS-422), by the same rule
// as `resumeIsReworded`: the stored package's resume PDF names a tailored version of its own
// application's job that carries `rewordedFrom`. Both package tables, the candidate's own rows
// only. Read-only, for To approve's reason ("Claude reworded your resume"); ids only.
export async function rewordedPackageRequests(
  db: Runner,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  // A malformed id is never queried: Postgres would throw on a bad uuid.
  const ids = [...new Set(requestIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return [];
  const result = (await db.execute(sql`
    select p.request_id as "requestId"
    from (
      select request_id, application_id, package from application_package
      where candidate_id = ${candidateId}
      union all
      select request_id, application_id, package from generic_application_package
      where candidate_id = ${candidateId}
    ) p
    join application a on a.id = p.application_id and a.candidate_id = ${candidateId}
    where p.request_id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
      and exists (
        select 1 from tailored_resume t
        where t.candidate_id = a.candidate_id and t.job_id = a.job_id
          and t.pdf_sha256 = p.package -> 'resume' ->> 'sha256'
          and jsonb_exists(t.resume, ${REWORDED_RESUME_KEY})
      )
  `)) as unknown as { rows: { requestId: string }[] };
  return [...new Set(result.rows.map((r) => r.requestId))];
}
