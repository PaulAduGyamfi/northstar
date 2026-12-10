import { randomUUID } from "node:crypto";
import { type CandidateId, err, ok, type Result } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { domainEvent, job } from "./schema.js";

// Paul's choices for one job's resume (NS-413 slice 2): resume lines (atom ids) he always keeps
// or leaves out, and the added skills he leaves off, by the SHA-256 of each one's lowercase name.
// No table: each save is one `resume.choices_set` event by `user` on the job, the newest current.
// The payload holds ids and hashes only, never resume text.

export type ResumeChoices = {
  keep: string[];
  leaveOut: string[];
  dropSkillSha256: string[];
};

export const EMPTY_CHOICES: ResumeChoices = { keep: [], leaveOut: [], dropSkillSha256: [] };

// A resume holds far fewer lines than this; a list past it is refused rather than stored.
export const MAX_CHOICES = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

export type ResumeChoicesRefusal =
  | { kind: "NotFound" }
  // A list holds something other than an id or a hash, is too long, or a line is both kept and
  // left out. Names the list only.
  | { kind: "Invalid"; field: keyof ResumeChoices };

// Sorted and without repeats, so the same choices always store the same payload.
const tidy = (list: readonly string[]): string[] => [...new Set(list)].sort();

export async function setResumeChoices(
  db: Db,
  input: { candidateId: CandidateId; jobId: string } & ResumeChoices,
  now: Date = new Date(),
): Promise<Result<{ changed: boolean }, ResumeChoicesRefusal>> {
  return inSpan("db.resume.choices", {}, async (span) => {
    const { candidateId, jobId } = input;
    if (!UUID.test(jobId)) return err({ kind: "NotFound" });
    const choices: ResumeChoices = {
      keep: tidy(input.keep),
      leaveOut: tidy(input.leaveOut),
      dropSkillSha256: tidy(input.dropSkillSha256),
    };
    for (const field of ["keep", "leaveOut"] as const) {
      const list = choices[field];
      if (list.length > MAX_CHOICES || !list.every((id) => UUID.test(id))) {
        return err({ kind: "Invalid", field });
      }
    }
    const hashes = choices.dropSkillSha256;
    if (hashes.length > MAX_CHOICES || !hashes.every((h) => SHA256.test(h))) {
      return err({ kind: "Invalid", field: "dropSkillSha256" });
    }
    // A line can't be both always kept and left out.
    if (choices.keep.some((id) => choices.leaveOut.includes(id))) {
      return err({ kind: "Invalid", field: "keep" });
    }
    span.setAttribute("northstar.resume.choices", count(choices));
    return db.transaction(async (tx) => {
      // The job's row lock, so two saves at once store in order and the newest wins.
      const [row] = await tx
        .select({ id: job.id })
        .from(job)
        .where(and(eq(job.candidateId, candidateId), eq(job.id, jobId)))
        .for("update");
      if (!row) return err({ kind: "NotFound" });
      const current = await readResumeChoices(tx, candidateId, jobId);
      if (JSON.stringify(current) === JSON.stringify(choices)) return ok({ changed: false });
      await appendEvent(tx, span, {
        candidateId,
        aggregate: `job:${jobId}`,
        type: "resume.choices_set",
        actor: "user",
        // The feed's template words it (packages/domain feed.ts); ids and hashes only.
        reason: "You changed what goes on a job's resume",
        payload: {
          jobId,
          ...choices,
          // The feed's counts, so its line never reads the lists.
          keepCount: choices.keep.length,
          leaveOutCount: choices.leaveOut.length,
          dropCount: choices.dropSkillSha256.length,
        },
        // Each save is its own change: Paul may change his mind and back.
        idempotencyKey: `job:${jobId}:resume_choices:${randomUUID()}`,
        at: now,
      });
      return ok({ changed: true });
    });
  });
}

// The newest stored choices for the job, or none (each list empty).
export async function readResumeChoices(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobId: string,
): Promise<ResumeChoices> {
  if (!UUID.test(jobId)) return EMPTY_CHOICES;
  const [row] = await db
    .select({ payload: domainEvent.payload })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.aggregate, `job:${jobId}`),
        eq(domainEvent.type, "resume.choices_set"),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  if (!row) return EMPTY_CHOICES;
  const p = row.payload as Partial<Record<keyof ResumeChoices, unknown>>;
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    keep: list(p.keep),
    leaveOut: list(p.leaveOut),
    dropSkillSha256: list(p.dropSkillSha256),
  };
}

function count(c: ResumeChoices): number {
  return c.keep.length + c.leaveOut.length + c.dropSkillSha256.length;
}
