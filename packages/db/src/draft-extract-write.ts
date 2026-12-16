import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, isNotNull, like, notInArray, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { companyIdFor, missingOf } from "./job-write.js";
import { companyWatch, domainEvent, job, jobSource } from "./schema.js";

// Drafts Northstar reads again with the `job-extract` route (NS-374 item 32): an HN comment or a
// feed item whose first line plain code couldn't read is saved with no title or company, and a
// draft is never scored. Each draft is tried once, recorded by one event keyed
// `job:<id>:draft_extract`, so a draft the model can't read never costs a second call.

export const draftExtractKey = (jobId: string) => `job:${jobId}:draft_extract`;
// The longest title or company it stores, as Paul's own fill (the API's `FieldText`).
export const DRAFT_NAME_MAX = 200;

export type ExtractableDraft = {
  jobId: string;
  // The posting's own link (its newest source), sent to the route with the text.
  url: string;
  title: string | null;
  // Whether the draft already has a company (Paul may have set one); never the name.
  hasCompany: boolean;
  // The posting's stored text: untrusted employer text, read only by the route.
  description: string;
};

// Only the candidate's active HN thread can expand a single pass. The
// model's daily budget and spend controls remain unchanged.
export async function hiringThreadNew(db: Db, candidateId: CandidateId) {
  const [row] = await db
    .select({ id: companyWatch.id })
    .from(companyWatch)
    .where(
      and(
        eq(companyWatch.candidateId, candidateId),
        eq(companyWatch.ats, "hn_hiring"),
        eq(companyWatch.status, "ok"),
        sql`${companyWatch.threadStartedAt} > northstar_gate_now() - interval '48 hours' and ${companyWatch.threadStartedAt} <= northstar_gate_now()`,
      ),
    )
    .limit(1);
  return !!row;
}

// The candidate's drafts with a description that were never tried, newest first.
export async function readExtractableDrafts(
  db: Db,
  candidateId: CandidateId,
  limit: number,
): Promise<ExtractableDraft[]> {
  const rows = await db
    .select({
      jobId: job.id,
      title: job.title,
      companyId: job.companyId,
      description: job.description,
    })
    .from(job)
    .where(
      and(
        eq(job.candidateId, candidateId),
        eq(job.status, "draft"),
        isNotNull(job.description),
        sql`btrim(${job.description}) <> ''`,
        notInArray(
          sql`'job:' || ${job.id}::text || ':draft_extract'`,
          db
            .select({ key: domainEvent.idempotencyKey })
            .from(domainEvent)
            .where(
              and(
                eq(domainEvent.candidateId, candidateId),
                like(domainEvent.idempotencyKey, "job:%:draft_extract"),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(job.firstSeenAt), job.id)
    .limit(limit);
  if (rows.length === 0) return [];
  // Each draft's newest source: the link the route is told the text came from.
  const sources = await db
    .select({ jobId: jobSource.jobId, url: jobSource.url })
    .from(jobSource)
    .where(
      and(
        eq(jobSource.candidateId, candidateId),
        inArray(
          jobSource.jobId,
          rows.map((r) => r.jobId),
        ),
      ),
    )
    .orderBy(desc(jobSource.fetchedAt), desc(jobSource.id));
  const urlOf = new Map<string, string>();
  for (const s of sources) if (!urlOf.has(s.jobId)) urlOf.set(s.jobId, s.url);
  return rows.flatMap((r) => {
    const url = urlOf.get(r.jobId);
    return url === undefined || r.description === null
      ? []
      : [
          {
            jobId: r.jobId,
            url,
            title: r.title,
            hasCompany: r.companyId !== null,
            description: r.description,
          },
        ];
  });
}

// What one attempt found: the checked title and company (null when not found), or why not.
export type DraftExtractOutcome =
  | { kind: "found"; title: string | null; company: string | null }
  | { kind: "not_a_job" }
  | { kind: "unreadable" }
  // The filled job would be a second copy of a job already saved (SRC-006): left a draft.
  | { kind: "duplicate" };

export type DraftExtractResult =
  // Filled at least one missing field; `ready` once it has both.
  | { kind: "filled"; status: "draft" | "ready"; fields: ("title" | "company")[] }
  // Tried, nothing to fill: recorded so it is never read again.
  | { kind: "tried"; outcome: "not_a_job" | "unreadable" | "not_found" | "duplicate" }
  // Already tried, or no longer a draft (Paul filled it meanwhile): nothing written.
  | { kind: "skipped" };

// Records one attempt, under the job's row lock: fills only the fields the draft still lacks (a
// field Paul set is never overwritten), and writes one event by `system` keyed
// `job:<id>:draft_extract`: `job.draft_completed` when it filled something, else
// `job.draft_extract_tried`. Payloads carry field names and a code, never a title or company.
export async function recordDraftExtract(
  db: Db,
  input: { candidateId: CandidateId; jobId: string; outcome: DraftExtractOutcome },
): Promise<DraftExtractResult> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: job.status, title: job.title, companyId: job.companyId })
      .from(job)
      .where(and(eq(job.id, input.jobId), eq(job.candidateId, input.candidateId)))
      .for("update");
    if (current?.status !== "draft") return { kind: "skipped" } as const;
    const key = draftExtractKey(input.jobId);
    const [seen] = await tx
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, input.candidateId), eq(domainEvent.idempotencyKey, key)),
      )
      .limit(1);
    if (seen) return { kind: "skipped" } as const;

    const o = input.outcome;
    // The caller checks names (packages/sources' plainName); this holds the length bound too, so
    // no caller can store a name longer than Paul's own fill takes.
    const bounded = (v: string | null | undefined) => {
      const t = v?.trim() ?? "";
      return t.length >= 1 && t.length <= DRAFT_NAME_MAX ? t : null;
    };
    const title = o.kind === "found" && current.title === null ? bounded(o.title) : null;
    const companyName =
      o.kind === "found" && current.companyId === null ? bounded(o.company) : null;
    const fields = [
      ...(title === null ? [] : ["title" as const]),
      ...(companyName === null ? [] : ["company" as const]),
    ];
    if (fields.length === 0) {
      const outcome = o.kind === "found" ? "not_found" : o.kind;
      await event(tx, input.candidateId, input.jobId, key, "job.draft_extract_tried", { outcome });
      return { kind: "tried", outcome } as const;
    }
    const companyId =
      companyName === null
        ? current.companyId
        : await companyIdFor(tx, input.candidateId, companyName);
    const newTitle = title ?? current.title;
    // job-write's own rule: ready once it has a title and a company.
    const missing = missingOf({ title: newTitle, company: companyId === null ? null : "set" });
    const status = missing.length === 0 ? "ready" : "draft";
    await tx
      .update(job)
      .set({ title: newTitle, companyId, status, missingFields: missing })
      .where(eq(job.id, input.jobId));
    await event(tx, input.candidateId, input.jobId, key, "job.draft_completed", {
      field: fields.join("_and_"),
      method: "model",
    });
    return { kind: "filled", status, fields } as const;
  });
}

async function event(
  tx: Pick<Db, "insert">,
  candidateId: CandidateId,
  jobId: string,
  key: string,
  type: "job.draft_completed" | "job.draft_extract_tried",
  payload: Record<string, string>,
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId,
    aggregate: `job:${jobId}`,
    type,
    actor: "system",
    // Fixed words: the feed reads the template for `job.draft_completed`, and this for the rest.
    reason:
      type === "job.draft_completed"
        ? "Northstar read a draft job's title or company from its posting"
        : "Northstar couldn't read a draft job's title and company from its posting",
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    idempotencyKey: key,
    occurredAt: new Date(),
  });
}
