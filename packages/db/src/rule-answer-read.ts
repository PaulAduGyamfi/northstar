import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray } from "drizzle-orm";
import { type AnswerLock, batchAnswers } from "./answer-locks.js";
import { bankAnswer } from "./answer-schema.js";
import { applicationPackage } from "./application-package-schema.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { jobForm } from "./job-form-schema.js";
import { fill } from "./package-approval.js";
import { application, company, job } from "./schema.js";

// All waiting packages containing a rule-banked answer, even if the user verified it for
// manual batch review. Notifications and single-card approval retain their original holds.
//
// A stored package doesn't record which bank answer filled a field, so this reads what it sends:
// any text the package holds that equals a rule-banked answer (short or long), with its company
// slot filled for the application's company as the Gate fills it. A text that matches nothing
// isn't a rule-banked answer, whoever filled it.
export async function ruleBankedAnswerPackages(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  return (await ruleAnswerReview(db, candidateId, requestIds)).map((row) => row.requestId);
}

export type RuleAnswerReview = {
  requestId: string;
  verified: boolean;
  offers: (AnswerLock & { fieldName: string })[];
};

export async function ruleAnswerReview(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<RuleAnswerReview[]> {
  if (requestIds.length === 0) return [];
  const banked = await db
    .select({ shortText: bankAnswer.shortText, longText: bankAnswer.longText })
    .from(bankAnswer)
    .innerJoin(
      approvalDecision,
      and(
        eq(approvalDecision.id, bankAnswer.approvalDecisionId),
        eq(approvalDecision.candidateId, candidateId),
      ),
    )
    .where(and(eq(bankAnswer.candidateId, candidateId), eq(approvalDecision.decidedBy, "policy")));
  if (banked.length === 0) return [];
  const templates = banked.flatMap((b) =>
    b.longText === null ? [b.shortText] : [b.shortText, b.longText],
  );

  const ids = [...requestIds];
  const stored = [
    ...(await db
      .select({ requestId: applicationPackage.requestId, pkg: applicationPackage.package })
      .from(applicationPackage)
      .where(
        and(
          eq(applicationPackage.candidateId, candidateId),
          inArray(applicationPackage.requestId, ids),
        ),
      )),
    ...(await db
      .select({
        requestId: genericApplicationPackage.requestId,
        pkg: genericApplicationPackage.package,
      })
      .from(genericApplicationPackage)
      .where(
        and(
          eq(genericApplicationPackage.candidateId, candidateId),
          inArray(genericApplicationPackage.requestId, ids),
        ),
      )),
  ];
  const appIds = [
    ...new Set(
      stored.flatMap((s) => {
        const id = (s.pkg as { applicationId?: unknown }).applicationId;
        return typeof id === "string" ? [id] : [];
      }),
    ),
  ];
  const companies = new Map(
    appIds.length === 0
      ? []
      : (
          await db
            .select({ id: application.id, name: company.name, jobId: job.id })
            .from(application)
            .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
            .leftJoin(
              company,
              and(eq(company.id, job.companyId), eq(company.candidateId, candidateId)),
            )
            .where(and(eq(application.candidateId, candidateId), inArray(application.id, appIds)))
        ).map((r) => [r.id, r]),
  );

  const jobIds = [...companies.values()].map((row) => row.jobId);
  const choices = await batchAnswers(db, candidateId);
  const forms = new Map(
    !choices.length || !jobIds.length
      ? []
      : (
          await db
            .selectDistinctOn([jobForm.jobId], {
              jobId: jobForm.jobId,
              ats: jobForm.ats,
              questions: jobForm.questions,
            })
            .from(jobForm)
            .where(and(eq(jobForm.candidateId, candidateId), inArray(jobForm.jobId, jobIds)))
            .orderBy(jobForm.jobId, desc(jobForm.position))
        ).map((f) => [f.jobId, f]),
  );
  const found: RuleAnswerReview[] = [];
  for (const s of stored) {
    const appId = (s.pkg as { applicationId?: unknown }).applicationId;
    const app = typeof appId === "string" ? companies.get(appId) : undefined;
    const name = app?.name?.trim() ?? "";
    // Each template as the Gate would fill it for this company; one with no slot is itself.
    const texts = new Set(
      templates.flatMap((t) => {
        const filled = fill(t, name);
        return filled === null ? [] : [filled];
      }),
    );
    const matches = stringsIn(s.pkg).filter((v) => texts.has(v));
    if (!matches.length) continue;
    // Count every occurrence, including values outside fields. Hidden inputs,
    // lists, unknown mappings and generic packages cannot be silently covered.
    const offers: RuleAnswerReview["offers"] = [];
    const form = app && forms.get(app.jobId);
    if (
      form &&
      "ats" in s.pkg &&
      form.ats === s.pkg.ats &&
      "fields" in s.pkg &&
      !Array.isArray(s.pkg.fields)
    ) {
      for (const [fieldName, value] of Object.entries(s.pkg.fields)) {
        if (typeof value !== "string" || !texts.has(value)) continue;
        const [q, ...others] = form.questions.filter((q) => q.fieldName === fieldName);
        if (!q || others.length || !(q.kind === "text" || q.kind === "textarea")) continue;
        const choice = choices.find((c) => c.question === q.label && c.text === value);
        if (choice) offers.push({ ...choice, fieldName });
      }
    }
    found.push({
      requestId: s.requestId,
      offers,
      verified: offers.length === matches.length && offers.every((o) => o.locked),
    });
  }
  return found;
}

// Every string a stored package holds, at any depth (both package shapes).
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(stringsIn);
  return [];
}
