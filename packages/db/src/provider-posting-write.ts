import type { CandidateId } from "@northstar/domain";
import { and, asc, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { type ProviderRemovalReason, providerPostingRemoval } from "./provider-posting-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, type JobProvider, job, jobSource } from "./schema.js";

// Provider postings (NS-515, the job-data provider's terms §9.8): takedowns and pruning. The only
// writer of provider_posting_removal. Nothing is hard-deleted: job_source and every table that
// references a job are append-only, and a job with an application keeps its whole history. A
// removal row makes the job read as closed (readClosedJobIds, isJobPostingClosed), and the job's
// own posting text is erased where personal data could sit in it. Events and spans carry ids,
// reasons and counts only, never a URL, title or text.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// How long a provider posting nobody applied to is kept after its first read (§9.8's 30 days).
export const PROVIDER_RETENTION_DAYS = 30;
// At most this many jobs pruned a pass, so one pass stays short; the next pass takes the rest.
export const PRUNE_BATCH = 200;

export type TakedownReason = Exclude<ProviderRemovalReason, "expired">;

export type TakedownResult =
  // No source of this candidate's carries that provider posting ID.
  | { status: "not_found" }
  // The same notice was recorded before: nothing stored.
  | { status: "unchanged"; jobId: string }
  | { status: "removed"; jobId: string; erased: boolean };

// The reasons whose notice also erases the job's own text: personal data may sit in it, and an
// expired posting has nothing left to show.
const ERASES: ReadonlySet<ProviderRemovalReason> = new Set(["personal_data", "expired"]);

// Hides (and for `personal_data`, erases) one provider posting on a takedown notice. Safe to
// repeat: one row per posting and reason, and the second call stores nothing.
export async function deleteByExternalProviderId(
  db: Db,
  input: {
    candidateId: CandidateId;
    provider: JobProvider;
    providerPostingId: string;
    reason: TakedownReason;
    now?: Date;
  },
): Promise<TakedownResult> {
  return inSpan(
    "provider.takedown",
    { "provider.name": input.provider, "provider.reason": input.reason },
    (span) =>
      db.transaction(async (tx) => {
        const [source] = await tx
          .select({ jobId: jobSource.jobId })
          .from(jobSource)
          .where(
            and(
              eq(jobSource.candidateId, input.candidateId),
              eq(jobSource.provider, input.provider),
              eq(jobSource.providerPostingId, input.providerPostingId),
            ),
          );
        if (!source) return { status: "not_found" } as const;
        const stored = await removeJob(tx, span, {
          candidateId: input.candidateId,
          jobId: source.jobId,
          provider: input.provider,
          providerPostingId: input.providerPostingId,
          reason: input.reason,
          now: input.now ?? new Date(),
        });
        if (!stored) return { status: "unchanged", jobId: source.jobId } as const;
        return {
          status: "removed",
          jobId: source.jobId,
          erased: stored.erased,
        } as const;
      }),
  );
}

// Records the removal and, when the reason calls for it, erases the job's text, under the job's
// row lock (the lock setJobField and the backfills take), so a concurrent edit can't write text
// back between the two. Returns null when nothing was stored.
async function removeJob(
  tx: Tx,
  span: Parameters<typeof appendEvent>[1],
  r: {
    candidateId: CandidateId;
    jobId: string;
    provider: JobProvider;
    providerPostingId: string;
    reason: ProviderRemovalReason;
    now: Date;
    // Pruning only: skip the job if an application or another source arrived since it was read.
    pruning?: boolean;
  },
): Promise<{ erased: boolean } | null> {
  await tx
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.id, r.jobId), eq(job.candidateId, r.candidateId)))
    .for("update");
  // The job's sources, oldest first: the first one wrote the job's text (a merge never changes it).
  const sources = await tx
    .select({ method: jobSource.method })
    .from(jobSource)
    .where(and(eq(jobSource.candidateId, r.candidateId), eq(jobSource.jobId, r.jobId)))
    .orderBy(asc(jobSource.fetchedAt), asc(jobSource.id));
  if (r.pruning) {
    if (sources.some((x) => x.method !== "provider")) return null;
    const [applied] = await tx
      .select({ id: application.id })
      .from(application)
      .where(and(eq(application.candidateId, r.candidateId), eq(application.jobId, r.jobId)))
      .limit(1);
    if (applied) return null;
  }
  const inserted = await tx
    .insert(providerPostingRemoval)
    .values({
      candidateId: r.candidateId,
      jobId: r.jobId,
      provider: r.provider,
      providerPostingId: r.providerPostingId,
      reason: r.reason,
    })
    .onConflictDoNothing()
    .returning({ id: providerPostingRemoval.id });
  if (inserted.length === 0) return null;
  // Erase only text the provider supplied: a job first found another way (Paul's link, a board
  // poll) keeps its employer's text.
  const erased = ERASES.has(r.reason) && sources[0]?.method === "provider";
  if (erased) {
    // Title and company stay: a ready job needs them (a CHECK), and an application's history
    // names its job by them. The posting's body is what could hold a person's details.
    await tx
      .update(job)
      .set({ description: null, requirements: [], niceToHaves: [] })
      .where(and(eq(job.id, r.jobId), eq(job.candidateId, r.candidateId)));
  }
  await appendEvent(tx, span, {
    candidateId: r.candidateId,
    aggregate: `job:${r.jobId}`,
    type: "job.provider_removed",
    actor: "system",
    reason: erased
      ? "A job-data provider's posting was taken down and its text erased."
      : "A job-data provider's posting was taken down.",
    payload: { jobId: r.jobId, removalId: inserted[0]?.id, reason: r.reason, erased },
    idempotencyKey: `provider_posting_removal:${inserted[0]?.id}`,
    at: r.now,
  });
  return { erased };
}

// Prunes provider postings past the retention window: jobs whose every source is a provider's,
// with no application and no erasing removal yet, first read over PROVIDER_RETENTION_DAYS ago. Each is
// erased and recorded as `expired`, oldest first, at most PRUNE_BATCH a pass. One failing job is
// counted and never stops the others. Counts only on the span.
export async function pruneExpiredProviderPostings(
  db: Db,
  candidateId: CandidateId,
  now: Date = new Date(),
): Promise<{ pruned: number; failed: number }> {
  return inSpan("provider.prune", {}, async (span) => {
    const cutoff = new Date(now.getTime() - PROVIDER_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const due = await readPrunable(db, candidateId, cutoff);
    let pruned = 0;
    let failed = 0;
    for (const d of due) {
      try {
        const stored = await db.transaction((tx) =>
          removeJob(tx, span, { candidateId, ...d, reason: "expired", now, pruning: true }),
        );
        if (stored) pruned++;
      } catch {
        // Our database: this job is taken again on the next pass.
        failed++;
      }
    }
    span.setAttributes({
      "provider.due": due.length,
      "provider.pruned": pruned,
      "provider.failed": failed,
    });
    return { pruned, failed };
  });
}

// The prunable jobs with their provider posting (the oldest provider source), oldest first.
async function readPrunable(
  db: Db,
  candidateId: CandidateId,
  cutoff: Date,
): Promise<{ jobId: string; provider: JobProvider; providerPostingId: string }[]> {
  const otherSource = db
    .select({ one: sql`1` })
    .from(jobSource)
    .where(
      and(
        eq(jobSource.candidateId, candidateId),
        eq(jobSource.jobId, job.id),
        sql`${jobSource.method} <> 'provider'`,
      ),
    );
  const anApplication = db
    .select({ one: sql`1` })
    .from(application)
    .where(and(eq(application.candidateId, candidateId), eq(application.jobId, job.id)));
  // Only an erasing removal ends retention: a job taken down for an objection still had its text
  // kept, so it is pruned (erased) like any other once past the window.
  const anErasure = db
    .select({ one: sql`1` })
    .from(providerPostingRemoval)
    .where(
      and(
        eq(providerPostingRemoval.candidateId, candidateId),
        eq(providerPostingRemoval.jobId, job.id),
        inArray(providerPostingRemoval.reason, ["personal_data", "expired"]),
      ),
    );
  const rows = await db
    .select({
      jobId: job.id,
      provider: jobSource.provider,
      providerPostingId: jobSource.providerPostingId,
      readAt: jobSource.fetchedAt,
    })
    .from(job)
    .innerJoin(
      jobSource,
      and(
        eq(jobSource.jobId, job.id),
        eq(jobSource.candidateId, candidateId),
        eq(jobSource.method, "provider"),
      ),
    )
    .where(
      and(
        eq(job.candidateId, candidateId),
        lt(job.firstSeenAt, cutoff),
        notExists(otherSource),
        notExists(anApplication),
        notExists(anErasure),
      ),
    )
    .orderBy(asc(job.firstSeenAt), asc(job.id), asc(jobSource.fetchedAt))
    .limit(PRUNE_BATCH * 2);
  // One posting per job (a job merged from two provider postings is pruned once, by its first).
  const seen = new Set<string>();
  const due: { jobId: string; provider: JobProvider; providerPostingId: string }[] = [];
  for (const r of rows) {
    if (seen.has(r.jobId) || !r.provider || !r.providerPostingId) continue;
    seen.add(r.jobId);
    due.push({
      jobId: r.jobId,
      provider: r.provider as JobProvider,
      providerPostingId: r.providerPostingId,
    });
    if (due.length === PRUNE_BATCH) break;
  }
  return due;
}

// Whether the given jobs carry a provider removal (for tests and callers that need the reason
// apart from closure); ids only.
export async function readProviderRemovals(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobIds: readonly string[],
): Promise<{ jobId: string; reason: ProviderRemovalReason }[]> {
  if (jobIds.length === 0) return [];
  const rows = await db
    .select({ jobId: providerPostingRemoval.jobId, reason: providerPostingRemoval.reason })
    .from(providerPostingRemoval)
    .where(
      and(
        eq(providerPostingRemoval.candidateId, candidateId),
        inArray(providerPostingRemoval.jobId, [...jobIds]),
      ),
    );
  return rows.map((r) => ({ jobId: r.jobId, reason: r.reason as ProviderRemovalReason }));
}
