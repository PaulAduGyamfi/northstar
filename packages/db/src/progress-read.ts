import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { MAX_APPLICATIONS } from "./pipeline-read.js";
import { inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";

// Where each application is inside the preparing step (NS-318 slice 2b, live progress), beyond
// its status: read-only, from rows and events already stored. No new writes.

export type ApplicationProgressFacts = {
  // A tailored resume is stored for the application's job (NS-146), so tailoring is done.
  tailored: boolean;
  // The package step's stop (`package.needs_human`, NS-227) when it is the newest of the
  // application's own steps: no status move since. Reason codes and counts only, as stored.
  needs: Record<string, number> | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The shapes recordPackageNeedsHuman stores; anything else is left out, never passed on.
const CODE = /^[a-z][a-z0-9_]{0,63}$/;

function reasonsOf(payload: unknown): Record<string, number> | null {
  if (typeof payload !== "object" || payload === null) return null;
  const reasons = (payload as { reasons?: unknown }).reasons;
  if (typeof reasons !== "object" || reasons === null) return null;
  const out: Record<string, number> = {};
  for (const [code, n] of Object.entries(reasons)) {
    if (CODE.test(code) && Number.isInteger(n) && (n as number) >= 1) out[code] = n as number;
  }
  return Object.keys(out).length > 0 ? out : null;
}

// The facts for the given applications, keyed by id. Only the candidate's own applications
// appear; a malformed id is skipped without a query.
export async function readApplicationProgress(
  db: Db,
  candidateId: CandidateId,
  applicationIds: string[],
): Promise<Map<string, ApplicationProgressFacts>> {
  const ids = [...new Set(applicationIds.filter((id) => UUID.test(id)))].slice(0, MAX_APPLICATIONS);
  const facts = new Map<string, ApplicationProgressFacts>();
  if (ids.length === 0) return facts;
  return inSpan(
    "db.pipeline.progress",
    { "northstar.pipeline.applications": ids.length },
    async () => {
      const apps = await db
        .select({
          id: application.id,
          // Any stored version for the job counts: the tailor stores one per change.
          tailored: sql<boolean>`exists (select 1 from ${tailoredResume} where ${tailoredResume.jobId} = ${application.jobId} and ${tailoredResume.candidateId} = ${application.candidateId})`,
        })
        .from(application)
        .where(and(eq(application.candidateId, candidateId), inArray(application.id, ids)));
      for (const a of apps) facts.set(a.id, { tailored: a.tailored === true, needs: null });
      if (facts.size === 0) return facts;

      // Each application's newest status move or package stop, by event position.
      const aggregates = [...facts.keys()].map((id) => `application:${id}`);
      const newest = await db
        .selectDistinctOn([domainEvent.aggregate], {
          aggregate: domainEvent.aggregate,
          type: domainEvent.type,
          payload: domainEvent.payload,
        })
        .from(domainEvent)
        .where(
          and(
            eq(domainEvent.candidateId, candidateId),
            inArray(domainEvent.aggregate, aggregates),
            or(
              eq(domainEvent.type, "package.needs_human"),
              sql`${domainEvent.type} like 'application.%'`,
            ),
          ),
        )
        .orderBy(domainEvent.aggregate, desc(domainEvent.position));
      for (const e of newest) {
        if (e.type !== "package.needs_human") continue;
        const id = e.aggregate.slice("application:".length);
        const current = facts.get(id);
        if (current) current.needs = reasonsOf(e.payload);
      }
      return facts;
    },
  );
}
