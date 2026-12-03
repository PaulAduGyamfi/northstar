import {
  type CandidateId,
  evaluatePolicies,
  PackageFacts,
  type PolicyRule,
} from "@northstar/domain";
import { and, asc, eq, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import type { Db } from "./db.js";

// What an auto-approve rule would have done (NS-326), read-only: the rule replayed over the
// application packages filed in the last `PREVIEW_DAYS` days by the Gate's clock, oldest first,
// with their stored facts and the Gate's own evaluator, the daily limit counted per UTC day. It
// answers counts only. It doesn't know which of them Paul later rejected or undid, so it says what
// the rule would have sent, not what went out.

export const PREVIEW_DAYS = 30;
// The most requests a preview reads; a month of packages is far fewer.
const PREVIEW_MAX = 1000;

export type PolicyPreview = { looked: number; wouldSend: number; days: number };

export async function previewPolicy(
  db: Db,
  candidateId: CandidateId,
  rule: PolicyRule,
): Promise<PolicyPreview> {
  const rows = await db
    .select({
      facts: approvalRequest.facts,
      day: sql<string>`to_char(${approvalRequest.requestedAt} at time zone 'UTC', 'YYYY-MM-DD')`,
    })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "application_package"),
        sql`${approvalRequest.requestedAt} > northstar_gate_now() - make_interval(days => ${PREVIEW_DAYS})`,
      ),
    )
    .orderBy(asc(approvalRequest.requestedAt))
    .limit(PREVIEW_MAX);
  const perDay = new Map<string, number>();
  let wouldSend = 0;
  for (const row of rows) {
    // Facts are parsed again as they are read: a row that no longer parses counts as none.
    const parsed = PackageFacts.safeParse(row.facts);
    const facts = parsed.success ? parsed.data : null;
    const today = perDay.get(row.day) ?? 0;
    if (evaluatePolicies("application_package", facts, [rule], today).auto) {
      perDay.set(row.day, today + 1);
      wouldSend += 1;
    }
  }
  return { looked: rows.length, wouldSend, days: PREVIEW_DAYS };
}
