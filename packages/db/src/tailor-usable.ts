import { createHash } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { profileSource } from "./profile-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { readOriginalOnly } from "./resume-mode.js";
import { application, domainEvent } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";

// Which tailored resume a job may send (NS-403, #934). Since NS-374 R10 the tailor never saves a
// page that fails validateTailoredResume, but versions saved before that may have failed, and a
// refused tailoring must never quietly fall back to an older page.

export const TAILOR_REFUSED = "resume.tailor_refused";

export type UsableResume =
  | { kind: "usable"; format?: "docx"; version: number; pdfSha256: string }
  // The job's newest tailoring was refused after every usable version: nothing may go out.
  | { kind: "refused" }
  | { kind: "none" };

// The job's newest version that is from the current resume import (kind 'resume', not
// superseded), passed its own check when it was saved, and has a PDF. A page checked against an
// earlier import cites atoms the current master doesn't have, so the import rule is the
// database's form of "passes the check against the current master". A refusal recorded after it
// (its afterVersion at least this version's number) wins.
// With `evenIfRefused` (NS-413 slice 2, only for Paul's own choices page, never for sending) the
// newest valid version is given even after a refusal, so choices that made a page fail can still be
// seen and changed.
export async function readUsableTailoredResume(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
  options: { evenIfRefused?: boolean } = {},
): Promise<UsableResume> {
  const [current] = await db
    .select({
      id: profileSource.id,
      name: profileSource.fileName,
      original: profileSource.originalSha256,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    )
    // One current import is the rule; the newest wins if that ever didn't hold.
    .orderBy(desc(profileSource.importedAt))
    .limit(1);
  if (current && !current.original && /\.(pdf|docx)$/i.test(current.name)) return { kind: "none" };
  const [row] =
    current === undefined
      ? []
      : await db
          .select({ version: tailoredResume.version, pdfSha256: tailoredResume.pdfSha256 })
          .from(tailoredResume)
          .where(
            and(
              eq(tailoredResume.candidateId, candidateId),
              eq(tailoredResume.jobId, jobId),
              eq(tailoredResume.profileSourceId, current.id),
              isNotNull(tailoredResume.pdfSha256),
              // Only a strict JSON true counts: a missing or odd value never passes.
              sql`${tailoredResume.validation} -> 'ok' = 'true'::jsonb`,
            ),
          )
          .orderBy(desc(tailoredResume.version))
          .limit(1);
  const [refusal] = await db
    .select({ after: sql<number>`(${domainEvent.payload} ->> 'afterVersion')::int` })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.aggregate, `job:${jobId}`),
        eq(domainEvent.type, TAILOR_REFUSED),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  const usableVersion = row?.version ?? 0;
  if (!options.evenIfRefused && refusal !== undefined && Number(refusal.after) >= usableVersion) {
    return { kind: "refused" };
  }
  if (!current || row?.pdfSha256 == null) return { kind: "none" };
  // Do not fall back to an older version or substitute a different file.
  if (
    (row.pdfSha256 !== current.original || !/\.(pdf|docx)$/i.test(current.name)) &&
    (await readOriginalOnly(db, candidateId))
  ) {
    return { kind: "none" };
  }
  return {
    kind: "usable",
    ...(/\.docx$/i.test(current.name) ? { format: "docx" as const } : {}),
    version: row.version,
    pdfSha256: row.pdfSha256,
  };
}

export type TailorRefusal = {
  candidateId: CandidateId;
  jobId: string;
  profileSourceId: string;
  // The refused page's own SHA-256 (the caller's), for the key only: never stored.
  pageSha256: string;
  failures: number;
};

const SHA = /^[0-9a-f]{64}$/;

// One resume.tailor_refused event per job, newest version and page: a daily rerun of the same
// page records it once. Counts and ids only; the page and its failures quote resume lines.
export async function recordTailorRefused(
  db: Db,
  input: TailorRefusal,
): Promise<{ recorded: boolean }> {
  if (!SHA.test(input.pageSha256)) throw new Error("pageSha256 is not a SHA-256");
  const failures = Math.max(0, Math.trunc(input.failures));
  try {
    return await inSpan("resume.tailor_refused", { "northstar.job.id": input.jobId }, (span) =>
      db.transaction(async (tx) => {
        const [latest] = await tx
          .select({ version: tailoredResume.version })
          .from(tailoredResume)
          .where(
            and(
              eq(tailoredResume.candidateId, input.candidateId),
              eq(tailoredResume.jobId, input.jobId),
            ),
          )
          .orderBy(desc(tailoredResume.version))
          .limit(1);
        const afterVersion = latest?.version ?? 0;
        const key = `job:${input.jobId}:tailor_refused:${afterVersion}:${input.pageSha256.slice(0, 32)}`;
        const [seen] = await tx
          .select({ id: domainEvent.id })
          .from(domainEvent)
          .where(
            and(
              eq(domainEvent.candidateId, input.candidateId),
              eq(domainEvent.idempotencyKey, key),
            ),
          )
          .limit(1);
        if (seen !== undefined) return { recorded: false };
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `job:${input.jobId}`,
          type: TAILOR_REFUSED,
          actor: "system",
          // Numbers and fixed words only: the feed line.
          reason: `The tailored resume failed its own check, so it wasn't saved: ${failures} problem${failures === 1 ? "" : "s"}`,
          payload: {
            jobId: input.jobId,
            profileSourceId: input.profileSourceId,
            afterVersion,
            failures,
          },
          idempotencyKey: key,
          at: new Date(),
        });
        return { recorded: true };
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters.
    throw new Error("resume.tailor_refused record failed");
  }
}

// The refused page's SHA-256, from the page the tailor built (stable keys), for the key above.
export function pageSha256(page: unknown): string {
  return createHash("sha256").update(stableJson(page)).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// A pending approval can predate original-file retention or a new upload.
// Never swap files under an approval. A stale package must be prepared again.
export async function resumeLayoutCurrent(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
  sha: string,
): Promise<boolean> {
  const [source] = await db
    .select({
      id: profileSource.id,
      name: profileSource.fileName,
      original: profileSource.originalSha256,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source || !/\.(pdf|docx)$/i.test(source.name))
    return !(await readOriginalOnly(db, candidateId));
  if (!source.original) return false;
  if (sha !== source.original && (await readOriginalOnly(db, candidateId))) return false;
  const [version] = await db
    .select({ id: tailoredResume.id })
    .from(tailoredResume)
    .innerJoin(
      profileSource,
      and(eq(profileSource.id, tailoredResume.profileSourceId), isNull(profileSource.supersededAt)),
    )
    .innerJoin(
      application,
      and(
        eq(application.jobId, tailoredResume.jobId),
        eq(application.candidateId, tailoredResume.candidateId),
      ),
    )
    .where(
      and(
        eq(application.id, applicationId),
        eq(application.candidateId, candidateId),
        eq(tailoredResume.profileSourceId, source.id),
        eq(tailoredResume.pdfSha256, sha),
        sql`${tailoredResume.validation}->'ok' = 'true'::jsonb`,
        sql`(${tailoredResume.pdfSha256} = ${source.original} or ${tailoredResume.resume}->>'layout'='edited')`,
      ),
    )
    .limit(1);
  return version !== undefined;
}
