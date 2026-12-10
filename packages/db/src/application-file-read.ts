import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, desc, eq, inArray } from "drizzle-orm";
import { extraFileFields, readApplicationFiles } from "./application-file-write.js";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { jobForm } from "./job-form-schema.js";
import { application } from "./schema.js";

// What the app shows about files Paul adds for an application's other uploads (#794 item 11,
// slice B). Read-only, scoped by the server's candidate. Labels are the employer's text: the API
// shows them through `postingText`. Never a file's bytes or name.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The same statuses setApplicationFile takes a file in.
const OPEN = new Set(["queued", "package_ready"]);

export type ApplicationFileField = {
  fieldName: string;
  label: string;
  required: boolean;
  // Paul's file for it, or null.
  added: { byteSize: number; addedAt: Date } | null;
};

// The upload fields the job's newest form asks for beside the resume and cover letter, each with
// Paul's file for this application. `open` says whether a file can still be added. Null when the
// candidate has no such application.
export async function readApplicationFileView(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ open: boolean; fields: ApplicationFileField[] } | null> {
  if (!UUID.test(applicationId)) return null;
  const [app] = await db
    .select({ status: application.status, jobId: application.jobId })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  if (!app) return null;
  const [form] = await db
    .select({ ats: jobForm.ats, questions: jobForm.questions })
    .from(jobForm)
    .where(and(eq(jobForm.candidateId, candidateId), eq(jobForm.jobId, app.jobId)))
    .orderBy(desc(jobForm.position))
    .limit(1);
  const files = await readApplicationFiles(db, candidateId, applicationId);
  return {
    open: OPEN.has(app.status),
    fields: extraFileFields(form?.ats === "greenhouse" ? form.questions : []).map((f) => {
      const added = files.get(f.fieldName);
      return {
        ...f,
        added: added === undefined ? null : { byteSize: added.byteSize, addedAt: added.addedAt },
      };
    }),
  };
}

// Which of these requests' stored packages send files Paul added, with each file's form label (the
// job's newest form; null when the form no longer names the field). A stored package that doesn't
// parse throws, so the Queue fails rather than show a card without saying it sends files.
export async function packagesWithExtraFiles(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<{ requestId: string; labels: (string | null)[] }[]> {
  const ids = requestIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const rows = await db
    .select({ requestId: applicationPackage.requestId, pkg: applicationPackage.package })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        inArray(applicationPackage.requestId, ids),
      ),
    );
  const result: { requestId: string; labels: (string | null)[] }[] = [];
  for (const r of rows) {
    const parsed = parsePackage(r.pkg);
    if (!parsed.ok) throw new Error("stored application package does not parse");
    const extras = parsed.value.extraFiles ?? [];
    if (extras.length === 0) continue;
    const view = await readApplicationFileView(db, candidateId, parsed.value.applicationId);
    const labels = new Map(view?.fields.map((f) => [f.fieldName, f.label]) ?? []);
    result.push({
      requestId: r.requestId,
      labels: extras.map((e) => labels.get(e.field) ?? null),
    });
  }
  return result;
}
