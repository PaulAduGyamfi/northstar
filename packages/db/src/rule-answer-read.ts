import type { CandidateId } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { bankAnswer } from "./answer-schema.js";
import { applicationPackage } from "./application-package-schema.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { fill } from "./package-approval.js";
import { application, company, job } from "./schema.js";

// Which waiting application packages send an answer a rule banked (NS-365, ADR-0043 as amended
// by Paul on 2026-12-09, option (a)): words nobody has read. Such a package is approved only on
// its own Queue card, with its answers shown, never in a batch or from the notification's Approve
// page. Read-only.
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
            .select({ id: application.id, name: company.name })
            .from(application)
            .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
            .leftJoin(
              company,
              and(eq(company.id, job.companyId), eq(company.candidateId, candidateId)),
            )
            .where(and(eq(application.candidateId, candidateId), inArray(application.id, appIds)))
        ).map((r) => [r.id, r.name?.trim() ?? ""]),
  );

  const found = new Set<string>();
  for (const s of stored) {
    const appId = (s.pkg as { applicationId?: unknown }).applicationId;
    const name = typeof appId === "string" ? (companies.get(appId) ?? "") : "";
    // Each template as the Gate would fill it for this company; one with no slot is itself.
    const texts = new Set(
      templates.flatMap((t) => {
        const filled = fill(t, name);
        return filled === null ? [] : [filled];
      }),
    );
    if (stringsIn(s.pkg).some((v) => texts.has(v))) found.add(s.requestId);
  }
  return ids.filter((id) => found.has(id));
}

// Every string a stored package holds, at any depth (both package shapes).
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(stringsIn);
  return [];
}
