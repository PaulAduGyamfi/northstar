import type { CandidateId } from "@northstar/domain";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "./db.js";
import { jobSource } from "./schema.js";

// Provider-supplied text (NS-537, Paul's choice on #1301). A job's text came from a job-data
// provider when its first source (oldest read, then id) is the provider's: a merge never changes a
// job's fields, so that first source wrote them. Such text never goes into an append-only table
// (company_snapshot quotes, fit_score evidence, tailored_resume notes), so a takedown (NS-515)
// never has to reach history: the job row is the one place it lives, and the one place erased.

// SQL true when the job whose id is `jobId` got its text from a provider. A correlated subquery,
// so it fits a WHERE on any query over jobs.
export function providerTextSql(jobId: AnyPgColumn | SQL): SQL<boolean> {
  return sql<boolean>`coalesce((
    select ${jobSource.method} = 'provider' from ${jobSource}
    where ${jobSource.jobId} = ${jobId}
    order by ${jobSource.fetchedAt}, ${jobSource.id}
    limit 1
  ), false)`;
}

// Whether one of the candidate's jobs got its text from a provider. Read inside the writer's own
// transaction, so the answer and the insert see the same sources.
export async function hasProviderText(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobId: string,
): Promise<boolean> {
  const [first] = await db
    .select({ method: jobSource.method })
    .from(jobSource)
    .where(and(eq(jobSource.candidateId, candidateId), eq(jobSource.jobId, jobId)))
    .orderBy(jobSource.fetchedAt, jobSource.id)
    .limit(1);
  return first?.method === "provider";
}

// What stands in for a posting's line the provider supplied: the line itself is never stored.
export const PROVIDER_LINE = "";
export const PROVIDER_NOT_CLAIMED = "not claimed: a requirement from this posting (no evidence)";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// Each entry's `requirement` replaced, everything else (kind, atom ids, counts) kept.
function blankRequirements(list: unknown): unknown {
  return Array.isArray(list)
    ? list.map((m) =>
        isRecord(m) && "requirement" in m ? { ...m, requirement: PROVIDER_LINE } : m,
      )
    : list;
}

// A fit score's evidence without the posting's requirement lines (`matched[].requirement`,
// `unmatched[].requirement`): the counts and kinds still say how the job scored.
export function scrubFitEvidence(evidence: Record<string, unknown>): Record<string, unknown> {
  return {
    ...evidence,
    matched: blankRequirements(evidence.matched),
    unmatched: blankRequirements(evidence.unmatched),
  };
}

// A tailored resume's `notClaimed` notes worded without the posting's requirement, one per note,
// so the approval card still says how many weren't claimed.
export function scrubTailoredResume(resume: Record<string, unknown>): Record<string, unknown> {
  return Array.isArray(resume.notClaimed)
    ? { ...resume, notClaimed: resume.notClaimed.map(() => PROVIDER_NOT_CLAIMED) }
    : resume;
}

// A pre-send score without the posting's missing keywords (`keywords.missing`), counts kept.
export function scrubTailorScore(score: Record<string, unknown>): Record<string, unknown> {
  const keywords = score.keywords;
  return isRecord(keywords) && Array.isArray(keywords.missing)
    ? { ...score, keywords: { ...keywords, missing: keywords.missing.map(() => PROVIDER_LINE) } }
    : score;
}
