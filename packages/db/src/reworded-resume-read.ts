import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// Does a package's resume PDF come from a tailored version Claude reworded (NS-187)? Such a
// version carries `rewordedFrom` in its stored resume (packages/profile, tailor/run.ts: the hash of
// the deterministic page it came from). Only versions of the application's own job are read, and
// any version naming that PDF counts, so a PDF shared by a plain and a reworded version waits for
// Paul. Read-only, for the Gate inside its filing transaction (#794); no table, no migration.

// The key tailor/run.ts stamps on a reworded version.
const REWORDED_KEY = "rewordedFrom";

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
      and jsonb_exists(t.resume, ${REWORDED_KEY})
    limit 1
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}
