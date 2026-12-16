import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { readGenericPackage } from "./generic-package-read.js";
import { experienceAtom, role } from "./profile-schema.js";
import { application } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";
import { readUsableTailoredResume } from "./tailor-usable.js";
import { newestLines } from "./tailor-write.js";

// The tailored resume an application request will send (NS-318 slice 1, APR-002, TLR-003), so
// Paul sees it in the Queue before he approves. Read-only. Everything is scoped by the server's
// candidate: the package behind the request, its application's job, the tailored version whose
// stored PDF is the package's own resume file, and that PDF's bytes. Any stored package reads,
// waiting or decided: it is read-only and the candidate's own. The resume and its bytes go
// back to the caller only, never into a span, an event or an error.

export type PackageResume = {
  jobId?: string;
  // The stored PDF the package names; null when the file isn't stored (a hand-made package).
  pdf: Uint8Array | null;
  // The tailored version behind that PDF (TailoredResume, packages/profile), or null when no
  // stored version names this file.
  resume: Record<string, unknown> | null;
  // How many lines the resume import that version came from holds, for "uses N of M lines".
  importLines: number | null;
  // Where each line came from (NS-413): every line of that import by its atom id, as the tailor
  // read it (Paul's newest accepted edit, else the imported line), and its roles by id. Empty
  // when no stored version is found.
  sourceLines: Record<string, string>;
  roles: Record<string, { title: string; employer: string }>;
  // Whether the version passed validateTailoredResume when it was saved (its stored `ok`).
  validationOk: boolean;
  // The added skills Paul turned off on that version, lowercase as stored (NS-413 slice 2: the
  // job page offers to put them back).
  droppedSkills: string[];
};

type StoredVersion = {
  resume: Record<string, unknown>;
  sourceId: string;
  validation: Record<string, unknown>;
  createdAt: Date;
  droppedSkills: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// null when the candidate has no package behind that request.
export async function readPackageResume(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<PackageResume | null> {
  if (!UUID.test(requestId)) return null;
  const found = await packageResumeOf(db, candidateId, requestId);
  if (found === null) return null;
  const { sha256, jobId } = found;

  const pdf = await readStoredFile(db, candidateId, sha256);
  // The newest version of this job's tailored resume whose PDF is the one the package sends: an
  // unchanged save keeps its first PDF, so one file can sit behind several versions.
  const [version] = await db
    .select({
      resume: tailoredResume.resume,
      sourceId: tailoredResume.profileSourceId,
      validation: tailoredResume.validation,
      createdAt: tailoredResume.createdAt,
      droppedSkills: tailoredResume.droppedSkills,
    })
    .from(tailoredResume)
    .where(
      and(
        eq(tailoredResume.candidateId, candidateId),
        eq(tailoredResume.jobId, jobId),
        eq(tailoredResume.pdfSha256, sha256),
      ),
    )
    .orderBy(desc(tailoredResume.version))
    .limit(1);
  if (!version) return emptyView(pdf);
  return { ...(await versionView(db, candidateId, version, pdf)), jobId };
}

// The resume a job sends now (NS-413, the job's own page): its usable tailored version
// (readUsableTailoredResume, the rule every sender follows) and that version's PDF. null when
// the job has none: none tailored yet, or the newest refused.
export async function readJobResume(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
  options: { evenIfRefused?: boolean } = {},
): Promise<PackageResume | null> {
  if (!UUID.test(jobId)) return null;
  const usable = await readUsableTailoredResume(db, candidateId, jobId, options);
  if (usable.kind !== "usable") return null;
  const [version] = await db
    .select({
      resume: tailoredResume.resume,
      sourceId: tailoredResume.profileSourceId,
      validation: tailoredResume.validation,
      createdAt: tailoredResume.createdAt,
      droppedSkills: tailoredResume.droppedSkills,
    })
    .from(tailoredResume)
    .where(
      and(
        eq(tailoredResume.candidateId, candidateId),
        eq(tailoredResume.jobId, jobId),
        eq(tailoredResume.version, usable.version),
      ),
    );
  if (!version) return null;
  const pdf = await readStoredFile(db, candidateId, usable.pdfSha256);
  return versionView(db, candidateId, version, pdf);
}

function emptyView(pdf: Uint8Array | null): PackageResume {
  return {
    pdf,
    resume: null,
    importLines: null,
    sourceLines: {},
    roles: {},
    validationOk: false,
    droppedSkills: [],
  };
}

// One stored version with what its lines came from, all from the same resume import.
async function versionView(
  db: Db,
  candidateId: CandidateId,
  version: StoredVersion,
  pdf: Uint8Array | null,
): Promise<PackageResume> {
  const atoms = await db
    .select({ id: experienceAtom.id, sourceQuote: experienceAtom.sourceQuote })
    .from(experienceAtom)
    .where(
      and(
        eq(experienceAtom.candidateId, candidateId),
        eq(experienceAtom.sourceId, version.sourceId),
      ),
    );
  // The lines as the tailor read them for this version: edits accepted later aren't its source.
  const edits =
    version.resume.layout === "original"
      ? undefined
      : await newestLines(db, candidateId, version.sourceId, version.createdAt);
  const roles = await db
    .select({ id: role.id, title: role.title, employer: role.employer })
    .from(role)
    .where(and(eq(role.candidateId, candidateId), eq(role.sourceId, version.sourceId)));
  return {
    pdf,
    resume: version.resume,
    importLines: atoms.length,
    sourceLines: Object.fromEntries(atoms.map((a) => [a.id, edits?.get(a.id) ?? a.sourceQuote])),
    roles: Object.fromEntries(roles.map((r) => [r.id, { title: r.title, employer: r.employer }])),
    // Only a strict true counts, as readUsableTailoredResume reads it.
    validationOk: version.validation.ok === true,
    droppedSkills: version.droppedSkills,
  };
}

// The resume file a stored package names and its application's job: the deterministic package
// first, else (NS-336) the general filler's, which names its resume the same way.
async function packageResumeOf(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<{ sha256: string; jobId: string } | null> {
  const [row] = await db
    .select({ package: applicationPackage.package, jobId: application.jobId })
    .from(applicationPackage)
    .innerJoin(
      application,
      and(
        eq(application.id, applicationPackage.applicationId),
        eq(application.candidateId, candidateId),
      ),
    )
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        eq(applicationPackage.requestId, requestId),
      ),
    );
  if (row) {
    const parsed = parsePackage(row.package);
    if (!parsed.ok) throw new Error("stored application package does not parse");
    return { sha256: parsed.value.resume.sha256, jobId: row.jobId };
  }
  const generic = await readGenericPackage(db, candidateId, requestId);
  if (generic === null) return null;
  // The job is read through the candidate's own application, as above.
  const [app] = await db
    .select({ jobId: application.jobId })
    .from(application)
    .where(
      and(eq(application.id, generic.applicationId), eq(application.candidateId, candidateId)),
    );
  return app ? { sha256: generic.resume.sha256, jobId: app.jobId } : null;
}
