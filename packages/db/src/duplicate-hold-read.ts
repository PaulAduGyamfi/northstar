import type { ApplicationStatus, CandidateId } from "@northstar/domain";
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Db } from "./db.js";
import {
  jobDuplicateConfirmation,
  jobDuplicateDismissal,
  jobDuplicateSuggestion,
} from "./job-embedding-schema.js";
import { application, company, job } from "./schema.js";

// Duplicates do no repeated work (NS-409, #980, SRC-006): which of the candidate's jobs a stored
// duplicate suggestion (NS-129) pairs with a job he already applied to. The queueing rule leaves
// them out. Jobs uses the application stage and posting board to explain why.

// An application that ended this way no longer stands for the role: rejected or withdrawn (Paul's
// or a closed posting's), the state machine's terminal statuses (`isTerminal`), as NS-354's
// company rule reads them. Anything else, from queued to an offer, does, ghosted included: a late
// reply revives a ghosted application, so its duplicate would be repeated work.
export const CLOSED_FOR_DUPLICATES = [
  "rejected",
  "withdrawn",
] as const satisfies readonly ApplicationStatus[];

// The job a duplicate stands for, and that job's application.
export type AppliedTwin = { jobId: string; applicationId: string };

// The candidate's stored duplicate pairs Paul didn't mark "Not the same job" (NS-284), as job ids.
export async function readDuplicatePairs(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<Array<[string, string]>> {
  const rows = await db
    .select({ a: jobDuplicateSuggestion.jobA, b: jobDuplicateSuggestion.jobB })
    .from(jobDuplicateSuggestion)
    .where(
      and(
        eq(jobDuplicateSuggestion.candidateId, candidateId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(jobDuplicateDismissal)
            .where(eq(jobDuplicateDismissal.suggestionId, jobDuplicateSuggestion.id)),
        ),
      ),
    );
  return rows.map((r) => [r.a, r.b]);
}

// For each of the candidate's jobs with no application of its own that a suggestion Paul didn't
// dismiss pairs with a job whose application isn't closed: that job and its application. When a
// job pairs with several, the newest application wins, so the answer never depends on row order.
export async function readDuplicatesOfApplied(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  // The pairs, when the caller read them already (the queue pass reads them once).
  given?: ReadonlyArray<readonly [string, string]>,
): Promise<Map<string, AppliedTwin>> {
  const pairs = (given ?? (await readDuplicatePairs(db, candidateId))).map(([a, b]) => ({ a, b }));
  const out = new Map<string, AppliedTwin>();
  if (pairs.length === 0) return out;
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  // Every application on those jobs, newest first: one per job (application_one_per_job).
  const apps = await db
    .select({ id: application.id, jobId: application.jobId, status: application.status })
    .from(application)
    .where(and(eq(application.candidateId, candidateId), inArray(application.jobId, ids)))
    .orderBy(desc(application.createdAt), desc(application.id));
  const appOf = new Map<string, { id: string; status: string }>();
  for (const a of apps) if (!appOf.has(a.jobId)) appOf.set(a.jobId, a);
  const closed = new Set<string>(CLOSED_FOR_DUPLICATES);
  const standing = (jobId: string) => {
    const a = appOf.get(jobId);
    return a !== undefined && !closed.has(a.status) ? a : null;
  };
  // Newest application first, so the first twin a job gets is the newest one it pairs with.
  const order = new Map(apps.map((a, i) => [a.jobId, i]));
  const rank = (jobId: string) => order.get(jobId) ?? Number.MAX_SAFE_INTEGER;
  const candidates = pairs
    .flatMap(({ a, b }) => [
      { job: a, twin: b },
      { job: b, twin: a },
    ])
    .sort((x, y) => rank(x.twin) - rank(y.twin));
  for (const { job, twin } of candidates) {
    // A job with its own application is done already; one with a twin stays with the first.
    if (appOf.has(job) || out.has(job)) continue;
    const app = standing(twin);
    if (app !== null) out.set(job, { jobId: twin, applicationId: app.id });
  }
  return out;
}

export type DuplicateContext = AppliedTwin & {
  suggestionId: string;
  confirmed: boolean;
  status: string;
  ats: string | null;
};

// Jobs needs a specific decision, not just a warning. Prefer a verified link over
// a newer uncertain match, then use the newest standing application, as the queue does.
export async function readDuplicateContext(db: Pick<Db, "select">, candidateId: CandidateId) {
  const pair = jobDuplicateSuggestion;
  const rows = await db
    .select({
      a: pair.jobA,
      b: pair.jobB,
      suggestionId: pair.id,
      confirmation: jobDuplicateConfirmation.id,
      applicationId: application.id,
      jobId: application.jobId,
      status: application.status,
      ats: job.ats,
    })
    .from(pair)
    .innerJoin(
      application,
      and(
        eq(application.candidateId, candidateId),
        or(eq(application.jobId, pair.jobA), eq(application.jobId, pair.jobB)),
      ),
    )
    .innerJoin(job, eq(job.id, application.jobId))
    .leftJoin(jobDuplicateConfirmation, eq(jobDuplicateConfirmation.suggestionId, pair.id))
    .leftJoin(jobDuplicateDismissal, eq(jobDuplicateDismissal.suggestionId, pair.id))
    .where(
      and(
        eq(pair.candidateId, candidateId),
        isNull(jobDuplicateDismissal.id),
        notInArray(application.status, [...CLOSED_FOR_DUPLICATES]),
      ),
    )
    .orderBy(
      desc(isNotNull(jobDuplicateConfirmation.id)),
      desc(application.createdAt),
      desc(application.id),
    );
  const out = new Map<string, DuplicateContext>();
  for (const { a, b, confirmation, ...row } of rows) {
    const other = row.jobId === a ? b : a;
    if (!out.has(other)) out.set(other, { ...row, confirmed: confirmation !== null });
  }
  return out;
}

// Serialize both sides of a queue race on the same suggestion rows, in order.
// Confirmation and dismissal lock these same rows. Check the standing applications
// in a separate statement after locking so that a concurrent winner is visible.
export async function hasLinkedApplication(
  tx: Pick<Db, "select">,
  candidateId: CandidateId,
  jobId: string,
) {
  const pair = jobDuplicateSuggestion;
  const pairs = await tx
    .select({ id: pair.id })
    .from(pair)
    .where(and(eq(pair.candidateId, candidateId), or(eq(pair.jobA, jobId), eq(pair.jobB, jobId))))
    .orderBy(pair.id)
    .for("update");
  if (!pairs.length) return false;
  const [linked] = await tx
    .select({ id: application.id })
    .from(pair)
    .innerJoin(jobDuplicateConfirmation, eq(jobDuplicateConfirmation.suggestionId, pair.id))
    .innerJoin(application, or(eq(application.jobId, pair.jobA), eq(application.jobId, pair.jobB)))
    .where(
      and(
        inArray(
          pair.id,
          pairs.map((p) => p.id),
        ),
        eq(application.candidateId, candidateId),
        ne(application.jobId, jobId),
        notInArray(application.status, [...CLOSED_FOR_DUPLICATES]),
      ),
    )
    .limit(1);
  return linked !== undefined;
}

// Bounded local comparisons against applications with standing. A pair
// already suggested, including a dismissed one, is never recreated.
export async function readRepostCandidates(db: Db, candidateId: CandidateId) {
  const fields = {
    id: job.id,
    company: company.name,
    title: job.title,
    location: job.location,
    requirements: job.requirements,
    description: sql<string>`left(${job.description},6000)`,
  };
  const ready = and(
    eq(job.candidateId, candidateId),
    eq(job.status, "ready"),
    isNotNull(job.description),
    isNotNull(job.location),
    sql`cardinality(${job.requirements}) > 0`,
  );
  const employer = and(eq(job.companyId, company.id), eq(company.candidateId, candidateId));
  const applied = await db
    .select(fields)
    .from(job)
    .innerJoin(company, employer)
    .innerJoin(
      application,
      and(eq(application.jobId, job.id), eq(application.candidateId, candidateId)),
    )
    .where(and(ready, notInArray(application.status, [...CLOSED_FOR_DUPLICATES])))
    .orderBy(desc(application.createdAt), job.id)
    .limit(500);
  if (!applied.length) return { applied, postings: [] };
  const postings = await db
    .select(fields)
    .from(job)
    .innerJoin(company, employer)
    .where(
      and(
        ready,
        sql`${job.firstSeenAt} >= northstar_gate_now() - interval '90 days'`,
        notExists(
          db
            .select({ id: application.id })
            .from(application)
            .where(and(eq(application.candidateId, candidateId), eq(application.jobId, job.id))),
        ),
        notExists(
          db
            .select({ id: jobDuplicateSuggestion.id })
            .from(jobDuplicateSuggestion)
            .where(
              and(
                eq(jobDuplicateSuggestion.candidateId, candidateId),
                or(
                  eq(jobDuplicateSuggestion.jobA, job.id),
                  eq(jobDuplicateSuggestion.jobB, job.id),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(job.firstSeenAt), job.id)
    .limit(1000);
  return { applied, postings };
}
