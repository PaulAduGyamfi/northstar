import {
  type CandidateId,
  type ContactDetails,
  latestSchool,
  type PostalAddress,
} from "@northstar/domain";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { readAddress } from "./address-write.js";
import { type FieldAnswer, readFieldAnswers } from "./answer-draft-write.js";
import type { BankAnswerView } from "./answer-write.js";
import { type ApplicationFile, readApplicationFiles } from "./application-file-write.js";
import { readNewestBankAnswers } from "./by-hand-fill-write.js";
import { readContact } from "./contact-write.js";
import { readDraftedCoverLetterSha } from "./cover-letter-draft-write.js";
import { readCoverLetter } from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { fitScore } from "./fit-schema.js";
import { type JobFormQuestion, jobForm } from "./job-form-schema.js";
import { education, profileSource } from "./profile-schema.js";
import { application, company, domainEvent, job, jobSource } from "./schema.js";
import { type ProfileSettingView, readProfileSettings } from "./settings-write.js";
import { readUsableTailoredResume } from "./tailor-usable.js";

// Everything one application package is assembled from (NS-227 slice 5, APPLY-001), read in one
// place for the caller in packages/pipeline. Read-only. Every row is the candidate's own.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PackageInputs = {
  application: { id: string; status: string; jobId: string };
  // For a banked answer's {company} slot; null when the job has no company.
  companyName: string | null;
  // The job's sources, oldest first: the caller picks the one its ATS adapter can open.
  sources: { ats: string | null; url: string; postingId: string | null }[];
  contact: ContactDetails | null;
  // Paul's postal address (NS-391), for an Oracle site's form; null when he stored none.
  address: PostalAddress | null;
  // The job's usable tailored version (NS-403, readUsableTailoredResume): the newest from the
  // current resume import that passed its own check and has a PDF; null when there is none.
  resume: { format?: "docx"; version: number; pdfSha256: string | null } | null;
  // The job's newest tailoring was refused after every usable version (NS-403): resume is null,
  // and the package stops with invalid_resume rather than no_resume_file.
  resumeRefused: boolean;
  // The cover letter a package may send (NS-390): Paul's own current letter's stored PDF SHA-256
  // (slice 2a), else the letter Northstar drafted for this application (slice 3), or null when
  // there is neither. His own always wins.
  coverLetterSha256: string | null;
  // True when coverLetterSha256 is Paul's own letter, false when it is a drafted one or none
  // (ADR-0050: only his own letter counts as his details).
  coverLetterIsPauls: boolean;
  // Files Paul added for this application's own upload fields (#794 item 11), by field name: the
  // only extra files a package may send.
  extraFiles: Map<string, ApplicationFile>;
  // The newest school in the current resume import (NS-497, latestSchool); null when there is none
  // or the profile doesn't say which is newest.
  school: string | null;
  settings: ProfileSettingView[];
  // The newest approved answer per canonical question.
  bank: BankAnswerView[];
  // This application's own approved answers to form questions no catalog question matches
  // (NS-374 item 10), by field name. Never banked, never another application's.
  fieldAnswers: FieldAnswer[];
  form: { ats: string; sha256: string; questions: JobFormQuestion[] } | null;
  fit: number | null;
  // The newest score's band (MAT-003): ADR-0050's rule sends only a job in the queue band.
  fitBand: string | null;
  // APPLY-003: this form's exact shape went out through the Apply Gateway on another job (see
  // seenBefore). Only stored shapes and the ledger count, never a model's or the extension's say.
  formSeenBefore: boolean;
};

export async function readPackageInputs(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<PackageInputs | null> {
  if (!UUID.test(applicationId)) return null;
  const [app] = await db
    .select({
      id: application.id,
      status: application.status,
      jobId: application.jobId,
      companyName: company.name,
    })
    .from(application)
    .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
    .leftJoin(company, and(eq(company.id, job.companyId), eq(company.candidateId, candidateId)))
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)))
    .limit(1);
  if (!app) return null;
  const jobId = app.jobId;

  const sources = await db
    .select({ ats: jobSource.ats, url: jobSource.url, postingId: jobSource.atsPostingId })
    .from(jobSource)
    .where(and(eq(jobSource.candidateId, candidateId), eq(jobSource.jobId, jobId)))
    .orderBy(asc(jobSource.fetchedAt), asc(jobSource.id));

  const usable = await readUsableTailoredResume(db, candidateId, jobId);
  const resume =
    usable.kind === "usable"
      ? {
          version: usable.version,
          pdfSha256: usable.pdfSha256,
          ...(usable.format ? { format: usable.format } : {}),
        }
      : null;

  const [form] = await db
    .select({ ats: jobForm.ats, sha256: jobForm.sha256, questions: jobForm.questions })
    .from(jobForm)
    .where(and(eq(jobForm.candidateId, candidateId), eq(jobForm.jobId, jobId)))
    .orderBy(desc(jobForm.position))
    .limit(1);

  const [fit] = await db
    .select({ score: fitScore.score, band: fitScore.band })
    .from(fitScore)
    .where(and(eq(fitScore.candidateId, candidateId), eq(fitScore.jobId, jobId)))
    // The same order as the pipeline's view (pipeline-read.ts), so both show one score.
    .orderBy(desc(fitScore.scoredAt), desc(fitScore.id))
    .limit(1);

  const bank = await readNewestBankAnswers(db, candidateId);
  const ownLetter = await currentLetterSha(db, candidateId);

  return {
    application: { id: app.id, status: app.status, jobId },
    companyName: app.companyName ?? null,
    sources,
    contact: await readContact(db, candidateId),
    address: await readAddress(db, candidateId),
    resume,
    resumeRefused: usable.kind === "refused",
    coverLetterSha256: ownLetter ?? (await readDraftedCoverLetterSha(db, candidateId, app.id)),
    coverLetterIsPauls: ownLetter !== null,
    extraFiles: await readApplicationFiles(db, candidateId, app.id),
    school: await readLatestSchool(db, candidateId),
    settings: await readProfileSettings(db, candidateId),
    bank,
    fieldAnswers: await readFieldAnswers(db, candidateId, app.id),
    form: form ?? null,
    fit: fit?.score ?? null,
    fitBand: fit?.band ?? null,
    formSeenBefore: form ? await seenBefore(db, candidateId, jobId, form) : false,
  };
}

// The education rows of the current resume only, as the tailor reads them (readResumeMaster): a
// LinkedIn import is also a current source, and may name the same school in other words.
async function readLatestSchool(db: Db, candidateId: CandidateId): Promise<string | null> {
  const rows = await db
    .select({
      school: education.school,
      startMonth: education.startMonth,
      endMonth: education.endMonth,
    })
    .from(education)
    .innerJoin(profileSource, eq(profileSource.id, education.sourceId))
    .where(
      and(
        eq(education.candidateId, candidateId),
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  return latestSchool(rows);
}

// The package caller's earlier rounds on one application (NS-227 slice 6): each round starts
// with its `queued -> package_ready` move, keyed `application:<id>:package:<packageId>:package_ready`
// (preparePackage). `rounds` counts them; `lastPackageId` is the newest round's package id. A
// rejected package sends the application back to queued, and the next round gets a new id.
export async function readPackageRounds(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ rounds: number; lastPackageId: string | null }> {
  if (!UUID.test(applicationId)) return { rounds: 0, lastPackageId: null };
  const prefix = `application:${applicationId}:package:`;
  const rows = await db
    .select({ key: domainEvent.idempotencyKey })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.aggregate, `application:${applicationId}`),
        // Only the round-opening move: the prefix, a uuid, then the status.
        sql`${domainEvent.idempotencyKey} ~ ${`^${prefix}[0-9a-f-]{36}:package_ready$`}`,
      ),
    )
    .orderBy(desc(domainEvent.position));
  const newest = rows[0]?.key ?? null;
  return {
    rounds: rows.length,
    lastPackageId: newest ? newest.slice(prefix.length, prefix.length + 36) : null,
  };
}

// APPLY-003: another job's application went out through the Apply Gateway (its ledger row
// finished `submitted`), and the form that job had when it went out (its newest form read before
// the submission started: the package was built before the claim) has this exact shape on the
// same ATS. Paul's own submissions (by hand,
// or "I submitted it" on a handoff) have no ledger row, so a form Northstar never filled is never
// "seen", and nor is a shape the other job only took on after it went out.
async function seenBefore(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
  form: { ats: string; sha256: string },
): Promise<boolean> {
  // The same cast as apply-write.ts: both drivers hand back `{ rows }`.
  const result = (await db.execute(sql`
    select exists (
      select 1
      from apply_submission s
      join application a on a.id = s.application_id and a.candidate_id = ${candidateId}
      join job_form f on f.candidate_id = ${candidateId} and f.job_id = a.job_id
      where s.candidate_id = ${candidateId}
        and s.status = 'submitted'
        and a.job_id <> ${jobId}
        and f.ats = ${form.ats}
        and f.sha256 = ${form.sha256}
        and f.position = (
          select max(f2.position) from job_form f2
          where f2.candidate_id = ${candidateId} and f2.job_id = a.job_id
            and f2.read_at <= s.started_at
        )
    ) as seen`)) as unknown as { rows: { seen: boolean }[] };
  return result.rows[0]?.seen === true;
}

// Paul's current cover letter's SHA-256 (NS-390 slice 2b), only while its file is stored as the
// candidate's own: a letter whose bytes can't be read is no letter a package may name.
async function currentLetterSha(db: Db, candidateId: CandidateId): Promise<string | null> {
  const letter = await readCoverLetter(db, candidateId);
  if (letter === null) return null;
  return (await readStoredFile(db, candidateId, letter.sha256)) === null ? null : letter.sha256;
}
