import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, max, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { MAX_APPLICATIONS } from "./pipeline-read.js";
import { inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";

// Where each application is inside the preparing step (NS-318 slice 2b, live progress), beyond
// its status: read-only, from rows and events already stored. No new writes.

export type ApplicationProgressFacts = {
  // A tailored resume was stored for the application's job since the application was created
  // (NS-146): one Paul made earlier with `profile tailor` doesn't count as this one's tailoring.
  tailored: boolean;
  // The saved version marks the transition into filling for this application.
  tailoredAt?: Date;
  // The package step's stop (`package.needs_human`, NS-227) when it is the newest of the
  // application's own steps: no status move since. Reason codes and counts only, as stored. A stop
  // met again on identical inputs after a move (say, removed and put back) is written again
  // (NS-492), so it reads as the stop it is, never as a cleared one.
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
        .select({ id: application.id, jobId: application.jobId, createdAt: application.createdAt })
        .from(application)
        .where(and(eq(application.candidateId, candidateId), inArray(application.id, ids)));
      if (apps.length === 0) return facts;
      // Each job's newest tailored version, compared in code with the application's start: a
      // version stored before it began (Paul's own `profile tailor`) isn't this one's tailoring.
      const tailoredAt = new Map(
        (
          await db
            .select({ jobId: tailoredResume.jobId, at: max(tailoredResume.createdAt) })
            .from(tailoredResume)
            .where(
              and(
                eq(tailoredResume.candidateId, candidateId),
                inArray(tailoredResume.jobId, [...new Set(apps.map((a) => a.jobId))]),
              ),
            )
            .groupBy(tailoredResume.jobId)
        ).map((t) => [t.jobId, t.at]),
      );
      for (const a of apps) {
        const at = tailoredAt.get(a.jobId);
        facts.set(
          a.id,
          at != null && at >= a.createdAt
            ? { tailored: true, tailoredAt: at, needs: null }
            : { tailored: false, needs: null },
        );
      }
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

// Start of the current stretch (NS-337): its newest step-changing status move,
// or creation. Filing the prepared package continues the same form step.
export async function readStepStartedAt(
  db: Db,
  candidateId: CandidateId,
  applicationIds: string[],
): Promise<Map<string, Date>> {
  const ids = [...new Set(applicationIds.filter((id) => UUID.test(id)))].slice(0, MAX_APPLICATIONS);
  const started = new Map<string, Date>();
  if (ids.length === 0) return started;
  return inSpan(
    "db.pipeline.step_started",
    { "northstar.pipeline.applications": ids.length },
    async () => {
      const apps = await db
        .select({ id: application.id, createdAt: application.createdAt })
        .from(application)
        .where(and(eq(application.candidateId, candidateId), inArray(application.id, ids)));
      for (const a of apps) started.set(a.id, a.createdAt);
      if (started.size === 0) return started;
      const moves = await db
        .selectDistinctOn([domainEvent.aggregate], {
          aggregate: domainEvent.aggregate,
          at: domainEvent.occurredAt,
        })
        .from(domainEvent)
        .where(
          and(
            eq(domainEvent.candidateId, candidateId),
            inArray(
              domainEvent.aggregate,
              [...started.keys()].map((id) => `application:${id}`),
            ),
            sql`${domainEvent.type} like 'application.%'`,
            // Exclude non-moves (NULL) and the handoff inside preparation. This
            // preserves the current queue entry even when a retry reused a resume.
            sql`${domainEvent.payload}->>'to' <> 'package_ready'`,
          ),
        )
        .orderBy(domainEvent.aggregate, desc(domainEvent.position));
      for (const m of moves) {
        const id = m.aggregate.slice("application:".length);
        if (started.has(id)) started.set(id, m.at);
      }
      return started;
    },
  );
}
