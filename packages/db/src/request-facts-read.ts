import type { CandidateId } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import type { Db } from "./db.js";

// What To approve says about why an application package needs Paul (NS-419), from the facts the
// Gate stored when it was filed: read-only, the candidate's own requests, counts and flags only
// (never a value). A request with no stored facts is left out.
export type RequestFacts = {
  // Northstar never sent this form (APPLY-003) or drives the site with the general filler.
  formSeenBefore: boolean;
  adapter: "known" | "generic";
  // Written answers that count as new: free text Paul hasn't approved word for word before.
  newWrittenAnswers: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function readRequestFacts(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<Map<string, RequestFacts>> {
  // A malformed id is never queried: Postgres would throw on a bad uuid.
  const ids = [...new Set(requestIds.filter((id) => UUID.test(id)))];
  const facts = new Map<string, RequestFacts>();
  if (ids.length === 0) return facts;
  const rows = await db
    .select({ id: approvalRequest.id, facts: approvalRequest.facts })
    .from(approvalRequest)
    .where(and(eq(approvalRequest.candidateId, candidateId), inArray(approvalRequest.id, ids)));
  for (const row of rows) {
    const f = row.facts;
    if (f === null || f === undefined) continue;
    facts.set(row.id, {
      formSeenBefore: f.formSeenBefore === true,
      adapter: f.adapter === "known" ? "known" : "generic",
      newWrittenAnswers: (f.answers ?? []).filter((a) => a.source === "new" && a.freeTextWords > 0)
        .length,
    });
  }
  return facts;
}
