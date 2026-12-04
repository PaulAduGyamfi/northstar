import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, count, desc, eq } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { readGenericPackage } from "./generic-package-read.js";
import { experienceAtom } from "./profile-schema.js";
import { application } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";

// The tailored resume an application request will send (NS-318 slice 1, APR-002, TLR-003), so
// Paul sees it in the Queue before he approves. Read-only. Everything is scoped by the server's
// candidate: the package behind the request, its application's job, the tailored version whose
// stored PDF is the package's own resume file, and that PDF's bytes. Any stored package reads,
// waiting or decided: it is read-only and the candidate's own. The resume and its bytes go
// back to the caller only, never into a span, an event or an error.

export type PackageResume = {
  // The stored PDF the package names; null when the file isn't stored (a hand-made package).
  pdf: Uint8Array | null;
  // The tailored version behind that PDF (TailoredResume, packages/profile), or null when no
  // stored version names this file.
  resume: Record<string, unknown> | null;
  // How many lines the resume import that version came from holds, for "uses N of M lines".
  importLines: number | null;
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
    .select({ resume: tailoredResume.resume, sourceId: tailoredResume.profileSourceId })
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
  if (!version) return { pdf, resume: null, importLines: null };

  const [lines] = await db
    .select({ n: count() })
    .from(experienceAtom)
    .where(
      and(
        eq(experienceAtom.candidateId, candidateId),
        eq(experienceAtom.sourceId, version.sourceId),
      ),
    );
  return { pdf, resume: version.resume, importLines: lines?.n ?? 0 };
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
