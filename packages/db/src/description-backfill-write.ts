import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, isNull, like, notInArray, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { domainEvent, job, jobSource } from "./schema.js";

// Descriptions read again (NS-374 item 30's backfill, #794): Workday's and SmartRecruiters' board
// listings carry no description, and jobs saved from them before the poll read each posting's
// details have none, so their requirements were never scored. Each such job is read once through
// the ATS's public posting API, recorded by one event keyed `job:<id>:description_read`, so a job
// whose posting answers nothing usable never costs a second request.

export const descriptionReadKey = (jobId: string) => `job:${jobId}:description_read`;
// The listings whose postings carry no description (packages/sources' `PostingDetail` kinds).
export const BACKFILL_ATS = ["workday", "smartrecruiters"] as const;
export type BackfillAts = (typeof BACKFILL_ATS)[number];

export type DescriptionGap = {
  jobId: string;
  ats: BackfillAts;
  // The posting's stored link on that ATS (its newest such source), read again as `jobs add`
  // would read it; never a link from a page.
  url: string;
};

// The candidate's ready jobs with no description, a Workday or SmartRecruiters source and no
// attempt recorded, freshest first (by posting date, else first seen).
export async function readDescriptionGaps(
  db: Db,
  candidateId: CandidateId,
  limit: number,
): Promise<DescriptionGap[]> {
  const rows = await db
    .select({ jobId: job.id })
    .from(job)
    .where(
      and(
        eq(job.candidateId, candidateId),
        eq(job.status, "ready"),
        isNull(job.description),
        sql`exists (select 1 from ${jobSource} where ${jobSource.jobId} = ${job.id}
          and ${jobSource.candidateId} = ${candidateId}
          and ${jobSource.ats} in ('workday', 'smartrecruiters'))`,
        notInArray(
          sql`'job:' || ${job.id}::text || ':description_read'`,
          db
            .select({ key: domainEvent.idempotencyKey })
            .from(domainEvent)
            .where(
              and(
                eq(domainEvent.candidateId, candidateId),
                like(domainEvent.idempotencyKey, "job:%:description_read"),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(sql`coalesce(${job.postedAt}, ${job.firstSeenAt})`), job.id)
    .limit(limit);
  if (rows.length === 0) return [];
  const sources = await db
    .select({ jobId: jobSource.jobId, ats: jobSource.ats, url: jobSource.url })
    .from(jobSource)
    .where(
      and(
        eq(jobSource.candidateId, candidateId),
        inArray(
          jobSource.jobId,
          rows.map((r) => r.jobId),
        ),
        inArray(jobSource.ats, [...BACKFILL_ATS]),
      ),
    )
    .orderBy(desc(jobSource.fetchedAt), desc(jobSource.id));
  const newest = new Map<string, DescriptionGap>();
  for (const s of sources) {
    if (newest.has(s.jobId)) continue;
    if (s.ats === "workday" || s.ats === "smartrecruiters") {
      newest.set(s.jobId, { jobId: s.jobId, ats: s.ats, url: s.url });
    }
  }
  return rows.flatMap((r) => {
    const gap = newest.get(r.jobId);
    return gap === undefined ? [] : [gap];
  });
}

// What one read found: the posting's text, or that it answered nothing usable (gone, no text, a
// shape we don't know, a link we can't read). A read that may pass (no answer, 429, 5xx) is never
// recorded: the next pass tries it again.
export type DescriptionReadOutcome =
  | { kind: "found"; description: string }
  | { kind: "unavailable" };

export type DescriptionReadResult =
  | { kind: "filled" }
  | { kind: "tried" }
  // Already read, no longer ready, or a description arrived meanwhile: nothing written.
  | { kind: "skipped" };

// Records one read, under the job's row lock: fills the description only while the job still has
// none (never over one Paul or a later poll stored), and writes one event by `system` keyed
// `job:<id>:description_read`: `job.description_read` when it filled it, else
// `job.description_read_tried`. Payloads carry the ATS and a code, never the text.
export async function recordDescriptionRead(
  db: Db,
  input: {
    candidateId: CandidateId;
    jobId: string;
    ats: BackfillAts;
    outcome: DescriptionReadOutcome;
  },
): Promise<DescriptionReadResult> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: job.status, description: job.description })
      .from(job)
      .where(and(eq(job.id, input.jobId), eq(job.candidateId, input.candidateId)))
      .for("update");
    if (current?.status !== "ready" || current.description !== null) {
      return { kind: "skipped" } as const;
    }
    const key = descriptionReadKey(input.jobId);
    const [seen] = await tx
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, input.candidateId), eq(domainEvent.idempotencyKey, key)),
      )
      .limit(1);
    if (seen) return { kind: "skipped" } as const;
    const text = input.outcome.kind === "found" ? input.outcome.description.trim() : "";
    if (text === "") {
      await event(tx, input, key, "job.description_read_tried", {
        ats: input.ats,
        outcome: "unavailable",
      });
      return { kind: "tried" } as const;
    }
    await tx.update(job).set({ description: text }).where(eq(job.id, input.jobId));
    await event(tx, input, key, "job.description_read", { ats: input.ats });
    return { kind: "filled" } as const;
  });
}

async function event(
  tx: Pick<Db, "insert">,
  input: { candidateId: CandidateId; jobId: string },
  key: string,
  type: "job.description_read" | "job.description_read_tried",
  payload: Record<string, string>,
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId: input.candidateId,
    aggregate: `job:${input.jobId}`,
    type,
    actor: "system",
    // Fixed words: the feed shows the event's reason for a type with no template.
    reason:
      type === "job.description_read"
        ? "Northstar read a saved job's description from its posting"
        : "Northstar couldn't read a saved job's description from its posting",
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    idempotencyKey: key,
    occurredAt: new Date(),
  });
}
