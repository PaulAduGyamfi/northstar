import { createHash } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { atomLineEdit } from "./audit-schema.js";
import type { Db } from "./db.js";
import { readStoredFile, storeFileIn } from "./file-write.js";
import { education, experienceAtom, profileSource, role, skill } from "./profile-schema.js";
import { hasProviderText, scrubTailoredResume, scrubTailorScore } from "./provider-text.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { readOriginalOnly } from "./resume-mode.js";
import { domainEvent, job } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";
import { TAILOR_REFUSED } from "./tailor-usable.js";

// Tailored resumes (NS-146, TLR-001/003/005): the reader that feeds packages/profile's tailor and
// the only writer of tailored_resume. Resume lines, requirements and skills stay in the table;
// events and spans carry ids, counts and flags only.

// The master resume in the shape packages/profile's MasterResume expects (it can't be imported
// from here: profile depends on db).
export type TailorMaster = {
  roles: {
    id: string;
    employer: string;
    title: string;
    startMonth: string | null;
    endMonth: string | null;
    isCurrent: boolean;
  }[];
  education: {
    school: string;
    degree: string | null;
    field: string | null;
    endMonth: string | null;
  }[];
  atoms: TailorAtom[];
  skills: string[];
  // Atoms of the current LinkedIn and personal-site imports (NS-567, ADR-0096): they may back an
  // added skill, never a resume line. Only the tailor's reader fills it; the audit doesn't use it.
  skillEvidence?: TailorAtom[];
};
export type TailorAtom = {
  id: string;
  roleId: string | null;
  what: string;
  how: string[];
  sourceQuote: string;
};
export type TailorJobView = {
  id: string;
  title: string | null;
  requirements: string[];
  niceToHaves: string[];
};
export type TailorInput = {
  originalOnly?: true;
  originalTextSha256?: string;
  original?: { bytes: Uint8Array; format: "pdf" | "docx" };
  profileSourceId: string;
  master: TailorMaster;
  job: TailorJobView;
};
export type TailorInputError =
  | { kind: "NoProfile" }
  | { kind: "JobNotFound" }
  | { kind: "JobNotReady" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The current resume import and a ready job of this candidate, or why not.
export async function readTailorInput(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
): Promise<{ ok: true; value: TailorInput } | { ok: false; error: TailorInputError }> {
  if (!UUID.test(jobId)) return { ok: false, error: { kind: "JobNotFound" } };
  const [row] = await db
    .select({
      id: job.id,
      title: job.title,
      status: job.status,
      requirements: job.requirements,
      niceToHaves: job.niceToHaves,
    })
    .from(job)
    .where(and(eq(job.id, jobId), eq(job.candidateId, candidateId)));
  if (!row) return { ok: false, error: { kind: "JobNotFound" } };
  if (row.status !== "ready") return { ok: false, error: { kind: "JobNotReady" } };
  const originalOnly = await readOriginalOnly(db, candidateId);
  const current = await readResumeMaster(db, candidateId, originalOnly);
  if (!current) return { ok: false, error: { kind: "NoProfile" } };
  const [source] = await db
    .select({
      sha: profileSource.originalSha256,
      name: profileSource.fileName,
      textSha: profileSource.textSha256,
    })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.id, current.profileSourceId),
        eq(profileSource.candidateId, candidateId),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return { ok: false, error: { kind: "NoProfile" } };
  const bytes = source.sha ? await readStoredFile(db, candidateId, source.sha) : null;
  const formatted = /\.(pdf|docx)$/i.test(source.name);
  if ((formatted && !bytes) || (originalOnly && !formatted))
    return { ok: false, error: { kind: "NoProfile" } };
  return {
    ok: true,
    value: {
      ...(originalOnly ? { originalOnly: true as const, originalTextSha256: source.textSha } : {}),
      profileSourceId: current.profileSourceId,
      ...(bytes
        ? {
            original: {
              bytes,
              format: /\.docx$/i.test(source.name) ? ("docx" as const) : ("pdf" as const),
            },
          }
        : {}),
      master: { ...current.master, skillEvidence: await readSkillEvidence(db, candidateId) },
      job: {
        id: row.id,
        title: row.title,
        requirements: row.requirements,
        niceToHaves: row.niceToHaves,
      },
    },
  };
}

// The current resume import as a master, or null when there is none. Each atom's line is its
// newest edit by Paul (NS-190, atom_line_edit) when he has accepted one, else the imported quote;
// the atom row itself never changes. Shared by the tailor (above) and the audit (audit-write.ts).
// Original files contain the imported quotes, never later edits.
export async function readResumeMaster(
  db: Db,
  candidateId: CandidateId,
  originalOnly = false,
): Promise<{ profileSourceId: string; master: TailorMaster } | null> {
  const [source] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        // The resume only (NS-133): a LinkedIn import is also a current source.
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!source) return null;
  const roles = await db
    .select({
      id: role.id,
      employer: role.employer,
      title: role.title,
      startMonth: role.startMonth,
      endMonth: role.endMonth,
      isCurrent: role.isCurrent,
    })
    .from(role)
    .where(eq(role.sourceId, source.id))
    .orderBy(asc(role.position));
  const schools = await db
    .select({
      school: education.school,
      degree: education.degree,
      field: education.field,
      endMonth: education.endMonth,
    })
    .from(education)
    .where(eq(education.sourceId, source.id))
    // Education has no stored order: newest first (ongoing first), then by name, so it's stable.
    .orderBy(sql`${education.endMonth} desc nulls first`, asc(education.school));
  const atoms = await db
    .select({
      id: experienceAtom.id,
      roleId: experienceAtom.roleId,
      what: experienceAtom.what,
      how: experienceAtom.how,
      sourceQuote: experienceAtom.sourceQuote,
    })
    .from(experienceAtom)
    .where(eq(experienceAtom.sourceId, source.id))
    .orderBy(asc(experienceAtom.position));
  const skills = await db
    .select({ name: skill.name })
    .from(skill)
    .where(eq(skill.sourceId, source.id))
    // Skills have no stored order: by name, so the same import always hashes the same.
    .orderBy(asc(skill.name));
  const edits = originalOnly ? undefined : await newestLines(db, candidateId, source.id);
  return {
    profileSourceId: source.id,
    master: {
      roles,
      education: schools,
      atoms: atoms.map((a) => ({ ...a, sourceQuote: edits?.get(a.id) ?? a.sourceQuote })),
      skills: skills.map((s) => s.name),
    },
  };
}

// The atoms of this candidate's current LinkedIn and personal-site imports (NS-567, ADR-0096),
// LinkedIn first, each in its import's order. Their roles aren't the resume's, so roleId is null:
// they back skills only. The quote is the imported one; Paul's line edits are for resume atoms.
export async function readSkillEvidence(db: Db, candidateId: CandidateId): Promise<TailorAtom[]> {
  const rows = await db
    .select({
      id: experienceAtom.id,
      what: experienceAtom.what,
      how: experienceAtom.how,
      sourceQuote: experienceAtom.sourceQuote,
    })
    .from(experienceAtom)
    .innerJoin(profileSource, eq(profileSource.id, experienceAtom.sourceId))
    .where(
      and(
        eq(experienceAtom.candidateId, candidateId),
        eq(profileSource.candidateId, candidateId),
        inArray(profileSource.kind, ["linkedin", "site"]),
        isNull(profileSource.supersededAt),
      ),
    )
    .orderBy(asc(profileSource.kind), asc(experienceAtom.position));
  return rows.map((a) => ({ ...a, roleId: null }));
}

// Each atom of the import's newest edited line (NS-190), by atom id. With `asOf` (NS-413), only
// edits made by then: the lines a stored version was tailored from.
export async function newestLines(
  db: Db,
  candidateId: CandidateId,
  sourceId: string,
  asOf?: Date,
): Promise<Map<string, string>> {
  const rows = await db
    .selectDistinctOn([atomLineEdit.atomId], {
      atomId: atomLineEdit.atomId,
      line: atomLineEdit.line,
    })
    .from(atomLineEdit)
    .innerJoin(experienceAtom, eq(experienceAtom.id, atomLineEdit.atomId))
    .where(
      and(
        eq(atomLineEdit.candidateId, candidateId),
        eq(experienceAtom.sourceId, sourceId),
        asOf === undefined ? undefined : lte(atomLineEdit.createdAt, asOf),
      ),
    )
    // Newest first per atom; the id breaks a same-instant tie so the pick is stable.
    .orderBy(atomLineEdit.atomId, desc(atomLineEdit.createdAt), desc(atomLineEdit.id));
  return new Map(rows.map((r) => [r.atomId, r.line]));
}

// What the event reports: counts and flags computed by the caller, never text.
export type TailorSummary = {
  lines: number;
  atoms: number;
  addedSkills: number;
  droppedSkills: number;
  notClaimed: number;
  keywordsCovered: number;
  keywordsTotal: number;
  titleMatch: "exact" | "partial" | "none" | "unknown";
  atsPass: boolean;
  valid: boolean;
  failures: number;
  // Independent-work entries and lines in the stored version (NS-231 slice 4, DX-010). Counts
  // only, never a title, line or link. Optional so callers and fixtures that tailor no work
  // needn't set them; `summarize` in packages/profile always does.
  workEntries?: number;
  workLines?: number;
  // The model reworded the lines and every check passed (NS-187); absent counts as no.
  reworded?: boolean;
};

export type SaveTailoredInput = {
  candidateId: CandidateId;
  jobId: string;
  profileSourceId: string;
  resume: Record<string, unknown>;
  validation: Record<string, unknown>;
  score: Record<string, unknown>;
  droppedSkills: string[];
  summary: TailorSummary;
  format?: "pdf" | "docx";
  // The document this version sends (NS-227), stored with a new version only.
  pdf: Uint8Array;
  // The SHA-256 of the contact block the render puts at the top (NS-333), absent without one. It
  // is part of the comparison, so a changed name, email or phone stores a new version and PDF
  // instead of keeping the old one; the contact itself is never stored in the row.
  contactSha256?: string;
  // What became of the model's rewording (NS-187), a code for the span only: never stored or
  // hashed, so a capped or reused run is visible in traces whether or not it saves.
  reword?: string;
};

// Stable JSON (sorted keys) so the same content always hashes the same.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// Stores a new version for the job with its PDF, or nothing when the newest version holds the
// same import, resume, toggles and score. The PDF isn't part of that comparison: pdf-lib stamps a
// creation time, so every render's bytes differ, and an unchanged version keeps its first PDF.
export async function saveTailoredResume(
  db: Db,
  input: SaveTailoredInput,
): Promise<{ version: number; saved: boolean }> {
  // A job whose text a job-data provider supplied keeps its requirement lines out of the stored
  // resume notes and score (NS-537): the row is append-only, and the text must stay erasable. Read
  // before the hash: a job's first source never changes (job_source is append-only).
  const providerText = await hasProviderText(db, input.candidateId, input.jobId);
  const resume = providerText ? scrubTailoredResume(input.resume) : input.resume;
  const score = providerText ? scrubTailorScore(input.score) : input.score;
  const dropped = [...new Set(input.droppedSkills.map((s) => s.toLowerCase()))].sort();
  const contentSha256 = createHash("sha256")
    // The score too: a changed job title or requirement changes it, so it isn't left stale.
    .update(
      // An absent contact is left out, so a version without one hashes as it always did.
      stable({
        source: input.profileSourceId,
        resume,
        dropped,
        score,
        contact: input.contactSha256,
      }),
    )
    .digest("hex");
  try {
    return await inSpan(
      "resume.tailor",
      {
        "northstar.job.id": input.jobId,
        "northstar.tailor.lines": input.summary.lines,
        ...(input.reword === undefined ? {} : { "northstar.tailor.reword": input.reword }),
      },
      (span) =>
        db.transaction(async (tx) => {
          const [latest] = await tx
            .select({
              version: tailoredResume.version,
              sha: tailoredResume.contentSha256,
              pdf: tailoredResume.pdfSha256,
            })
            .from(tailoredResume)
            .where(
              and(
                eq(tailoredResume.candidateId, input.candidateId),
                eq(tailoredResume.jobId, input.jobId),
              ),
            )
            .orderBy(desc(tailoredResume.version))
            .limit(1);
          // A version from before NS-227 has no PDF: the same content makes a new version with
          // one (the table is append-only, so the old row can't be given it).
          // A refusal recorded after the newest version (NS-403) makes that version unusable, so the
          // same passing content is stored again as a newer version, which clears the refusal.
          const refusedSince =
            latest !== undefined &&
            (
              await tx
                .select({ id: domainEvent.id })
                .from(domainEvent)
                .where(
                  and(
                    eq(domainEvent.candidateId, input.candidateId),
                    eq(domainEvent.aggregate, `job:${input.jobId}`),
                    eq(domainEvent.type, TAILOR_REFUSED),
                    sql`(${domainEvent.payload} ->> 'afterVersion')::int >= ${latest.version}`,
                  ),
                )
                .limit(1)
            ).length > 0;
          if (latest?.sha === contentSha256 && latest.pdf !== null && !refusedSince) {
            span.setAttribute("northstar.tailor.saved", false);
            return { version: latest.version, saved: false };
          }
          // Two saves racing for one version: the unique key fails one, nothing doubles.
          const version = (latest?.version ?? 0) + 1;
          const pdf = await storeFileIn(tx, {
            candidateId: input.candidateId,
            bytes: input.pdf,
            contentType:
              input.format === "docx"
                ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                : "application/pdf",
          });
          const [row] = await tx
            .insert(tailoredResume)
            .values({
              candidateId: input.candidateId,
              jobId: input.jobId,
              version,
              profileSourceId: input.profileSourceId,
              resume,
              validation: input.validation,
              score,
              droppedSkills: dropped,
              contentSha256,
              pdfSha256: pdf.sha256,
            })
            .returning({ id: tailoredResume.id, createdAt: tailoredResume.createdAt });
          if (!row) throw new Error("tailored_resume insert returned no row");
          const s = input.summary;
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `job:${input.jobId}`,
            type: "resume.tailored",
            actor: "user",
            // Numbers and fixed words only.
            reason: `Resume tailored (version ${version}): ${s.lines} line${s.lines === 1 ? "" : "s"}, ${s.keywordsCovered} of ${s.keywordsTotal} keywords, ${s.valid ? "every line cited" : `${s.failures} problem${s.failures === 1 ? "" : "s"} to fix`}${s.reworded === true ? ", reworded by Claude and checked" : ""}`,
            payload: {
              tailoredResumeId: row.id,
              jobId: input.jobId,
              profileSourceId: input.profileSourceId,
              version,
              ...s,
              // A hash and a size: never the bytes.
              pdfSha256: pdf.sha256,
              pdfBytes: pdf.byteSize,
            },
            idempotencyKey: `tailored_resume:${row.id}`,
            at: row.createdAt,
          });
          span.setAttribute("northstar.tailor.saved", true);
          return { version, saved: true };
        }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters (resume text).
    throw new Error("resume.tailor save failed");
  }
}

export type TailoredVersion = {
  version: number;
  profileSourceId: string;
  resume: Record<string, unknown>;
  validation: Record<string, unknown>;
  score: Record<string, unknown>;
  droppedSkills: string[];
  // The version's stored PDF (readStoredFile), or null for versions made before NS-227.
  pdfSha256: string | null;
  createdAt: Date;
};

// Every version made for a job, newest first.
export async function readTailoredResumes(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
): Promise<TailoredVersion[]> {
  if (!UUID.test(jobId)) return [];
  return db
    .select({
      version: tailoredResume.version,
      profileSourceId: tailoredResume.profileSourceId,
      resume: tailoredResume.resume,
      validation: tailoredResume.validation,
      score: tailoredResume.score,
      droppedSkills: tailoredResume.droppedSkills,
      pdfSha256: tailoredResume.pdfSha256,
      createdAt: tailoredResume.createdAt,
    })
    .from(tailoredResume)
    .where(and(eq(tailoredResume.candidateId, candidateId), eq(tailoredResume.jobId, jobId)))
    .orderBy(desc(tailoredResume.version));
}
