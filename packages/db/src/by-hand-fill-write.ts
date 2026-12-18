import {
  BY_HAND_REASON,
  type ByHandSite,
  byHandSite,
  byHandUrlOf,
  type CandidateId,
  copilotFillAt,
  copilotUrlOf,
  type FillFileMeta,
  FillFileMetas,
  genericHost,
} from "@northstar/domain";
import { and, asc, eq, inArray } from "drizzle-orm";
import { bankAnswer } from "./answer-schema.js";
import type { BankAnswerView } from "./answer-write.js";
import { readBankAnswer } from "./answer-write.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { readApplicationProgress } from "./progress-read.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, company, domainEvent, job, jobSource } from "./schema.js";

// The by-hand fill (NS-402, ADR-0048): what its grant checks, the newest banked answers it may
// give, and its one event. No table and no migration: the event is the record.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The first 16 hex of the grant's SHA-256 (the API's), as handoff.prefilled keys it.
const GRANT_KEY = /^[0-9a-f]{16}$/;

// `site` is a by-hand site, or (NS-477) `employer` for a Copilot page, whose `fillAt` names where
// the extension may fill it (the page's host, and a shared host's posting path). `fillAt` is null
// for a by-hand site: the extension knows those sites' own targets.
const FILL_METHODS = new Set(["ats_api", "jsonld"]);

export type ByHandTarget = {
  stopped: boolean;
  site: ByHandSite | "employer" | null;
  fillAt: { host: string; pathPrefix: string } | null;
  company: string | null;
};

// For the candidate's own application: whether its newest step is the `apply_by_hand` stop (the
// same rule as live progress, `readApplicationProgress`), the by-hand site its job's sources name
// (`byHandUrlOf`, oldest first, as the package step reads them) or since NS-477 its Copilot page
// (`copilotUrlOf`, with where it may be filled), and its company's stored name.
// Null for an unknown or another candidate's application. Read-only.
export async function readByHandTarget(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<ByHandTarget | null> {
  if (!UUID.test(applicationId)) return null;
  return inSpan("db.by_hand.target", {}, async (span) => {
    const [row] = await db
      .select({ jobId: application.jobId, companyName: company.name })
      .from(application)
      .innerJoin(job, eq(job.id, application.jobId))
      .leftJoin(company, eq(company.id, job.companyId))
      .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
    if (!row) return null;
    const sources = await db
      .select({
        ats: jobSource.ats,
        url: jobSource.url,
        postingId: jobSource.atsPostingId,
        method: jobSource.method,
      })
      .from(jobSource)
      .where(and(eq(jobSource.candidateId, candidateId), eq(jobSource.jobId, row.jobId)))
      .orderBy(jobSource.fetchedAt, jobSource.id);
    const url = byHandUrlOf(sources);
    // A Copilot page only when the job has no by-hand site, as the package step decides.
    const copilot = url === null ? copilotUrlOf(sources) : null;
    const page = copilot === null ? null : copilotFillAt(copilot);
    // The fill goes only to a host Northstar read the posting from itself (NS-477, as NS-404's
    // site suggestions): an ATS's API or the page's own JSON-LD. A feed item, HN comment or pasted
    // text names a link its author chose, so it never decides where Paul's answers are typed.
    const vouched =
      page !== null &&
      sources.some(
        (s) => FILL_METHODS.has(s.method) && genericHost(s.url)?.replace(/\.+$/, "") === page.host,
      );
    const fillAt = vouched ? page : null;
    const needs = (await readApplicationProgress(db, candidateId, [applicationId])).get(
      applicationId,
    )?.needs;
    const stopped = needs != null && Object.hasOwn(needs, BY_HAND_REASON);
    span.setAttribute("northstar.by_hand.stopped", stopped);
    return {
      stopped,
      site: url !== null ? byHandSite(url) : fillAt !== null ? "employer" : null,
      fillAt,
      company: row.companyName ?? null,
    };
  });
}

// The newest banked answer per canonical question, for the candidate. Read-only; the package
// step reads the bank the same way (readPackageInputs). With `approvedByPaulOnly` (the by-hand
// fill, NS-402), a question whose newest answer a rule banked (NS-365, ADR-0046: checked for names
// and numbers, never shown to Paul) is left out: ADR-0048 sends only what Paul approved himself,
// and the site's page could read a typed answer before he checks the form.
export async function readNewestBankAnswers(
  db: Db,
  candidateId: CandidateId,
  opts: { approvedByPaulOnly?: boolean } = {},
): Promise<BankAnswerView[]> {
  const ids = await db
    .selectDistinct({ canonicalId: bankAnswer.canonicalId })
    .from(bankAnswer)
    .where(eq(bankAnswer.candidateId, candidateId))
    .orderBy(asc(bankAnswer.canonicalId));
  const bank: BankAnswerView[] = [];
  for (const { canonicalId } of ids) {
    const answer = await readBankAnswer(db, candidateId, canonicalId);
    if (answer) bank.push(answer);
  }
  if (!opts.approvedByPaulOnly || bank.length === 0) return bank;
  const byRule = new Set(
    (
      await db
        .select({ id: bankAnswer.id })
        .from(bankAnswer)
        .innerJoin(approvalDecision, eq(approvalDecision.id, bankAnswer.approvalDecisionId))
        .where(
          and(
            eq(bankAnswer.candidateId, candidateId),
            eq(approvalDecision.candidateId, candidateId),
            eq(approvalDecision.decidedBy, "policy"),
            inArray(
              bankAnswer.id,
              bank.map((b) => b.answerId),
            ),
          ),
        )
    ).map((r) => r.id),
  );
  return bank.filter((b) => !byRule.has(b.answerId));
}

// `by_hand.prefilled`: Paul filled a by-hand site's form from Northstar. By `user`, on the
// application, keyed per grant so a replay stores nothing. The application id and counts only,
// never a label or value. Its type is not `application.*`: progress, step timing and the feed read
// those as status moves, and this moves nothing (so the `apply_by_hand` stop stays). Its feed
// line is its fixed-word `reason`.
export async function recordByHandPrefill(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    answerCount: number;
    contact: boolean;
    grantKey: string;
    // NS-522 (ADR-0080): served by the one-click match on an armed application, not a pasted code.
    // Nothing proves Paul made that request, so its actor is the extension's, never `user`, and
    // `grantKey` is the arm's key.
    via?: "match";
    // NS-523 (ADR-0083): the files served with an armed fill, by role, hash and size only.
    files?: FillFileMeta[];
  },
): Promise<{ ok: true } | { ok: false; error: { kind: "NotFound" | "InvalidInput" } }> {
  if (
    !UUID.test(input.applicationId) ||
    !GRANT_KEY.test(input.grantKey) ||
    !Number.isInteger(input.answerCount) ||
    input.answerCount < 0 ||
    input.answerCount > 1000 ||
    // Role, hash and size only, at most one file of each role (ADR-0083).
    (input.files !== undefined && !FillFileMetas.safeParse(input.files).success)
  )
    return { ok: false, error: { kind: "InvalidInput" } };
  return inSpan("db.by_hand.prefilled", {}, (span) =>
    db.transaction(async (tx) => {
      const [owned] = await tx
        .select({ id: application.id })
        .from(application)
        .where(
          and(
            eq(application.id, input.applicationId),
            eq(application.candidateId, input.candidateId),
          ),
        );
      if (!owned) return { ok: false, error: { kind: "NotFound" } } as const;
      const key = `application:${input.applicationId}:by_hand_prefilled:${input.grantKey}`;
      const [seen] = await tx
        .select({ id: domainEvent.id })
        .from(domainEvent)
        .where(
          and(eq(domainEvent.candidateId, input.candidateId), eq(domainEvent.idempotencyKey, key)),
        );
      if (seen) return { ok: true } as const;
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `application:${input.applicationId}`,
        type: "by_hand.prefilled",
        actor: input.via === "match" ? "agent:extension" : "user",
        reason:
          input.via === "match"
            ? "The extension filled a job site's form from Northstar"
            : "You filled a job site's form from Northstar",
        payload: {
          applicationId: input.applicationId,
          answers: input.answerCount,
          contact: input.contact,
          ...(input.via === "match" ? { method: "match" } : {}),
          ...(input.files === undefined || input.files.length === 0 ? {} : { files: input.files }),
        },
        idempotencyKey: key,
        at: new Date(),
      });
      return { ok: true } as const;
    }),
  );
}
