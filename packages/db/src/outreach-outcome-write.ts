import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { outreachTarget } from "./outreach-schema.js";
import { inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

// What came of writing to someone (NS-538 slice 4c-1, OUT-007): Paul's own word that a person he
// picked replied, referred him or introduced him. No table: one `outreach.outcome` event by `user`
// on the application, once per person and outcome, so it shows on the application's timeline.
// The payload is ids, the outcome and the person's role only (ADR-0085 item 4): never a name or
// address. Forget deletes the person, not these events, which name no one.

export const OUTREACH_OUTCOMES = ["replied", "referral", "intro"] as const;
export type OutreachOutcome = (typeof OUTREACH_OUTCOMES)[number];

// The timeline's line for each outcome, fixed words only (the feed shows a reason as written).
const OUTCOME_LINES: Record<OutreachOutcome, string> = {
  replied: "Someone you wrote to replied",
  referral: "Someone you wrote to referred you",
  intro: "Someone you wrote to introduced you to someone",
};

const outcomeKey = (targetId: string, outcome: OutreachOutcome) =>
  `outreach.outcome:${targetId}:${outcome}`;

export async function recordOutreachOutcome(
  db: Db,
  input: { candidateId: CandidateId; targetId: string; outcome: OutreachOutcome },
): Promise<"recorded" | "already" | "not_found"> {
  return inSpan("outreach.outcome", { "northstar.outreach.outcome": input.outcome }, () =>
    db.transaction(async (tx) => {
      // The candidate's lock, as every outreach write takes: Forget can't remove the person midway.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const [target] = await tx
        .select({ applicationId: outreachTarget.applicationId, role: outreachTarget.role })
        .from(outreachTarget)
        .where(
          and(
            eq(outreachTarget.id, input.targetId),
            eq(outreachTarget.candidateId, input.candidateId),
          ),
        );
      if (!target) return "not_found";
      const stored = await tx
        .insert(domainEvent)
        .values({
          id: randomUUID(),
          candidateId: input.candidateId,
          aggregate: `application:${target.applicationId}`,
          type: "outreach.outcome",
          actor: "user",
          reason: OUTCOME_LINES[input.outcome],
          inputsSummary: "",
          // `applicationId` puts it on the application's timeline.
          payload: {
            applicationId: target.applicationId,
            targetId: input.targetId,
            outcome: input.outcome,
            role: target.role,
          },
          links: [],
          traceId: null,
          idempotencyKey: outcomeKey(input.targetId, input.outcome),
          occurredAt: new Date(),
        })
        .onConflictDoNothing({ target: [domainEvent.candidateId, domainEvent.idempotencyKey] })
        .returning({ id: domainEvent.id });
      return stored.length === 0 ? "already" : "recorded";
    }),
  );
}

// The outcomes recorded for an application's people, for its page: target ids and outcomes only.
export async function readOutreachOutcomes(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ targetId: string; outcome: OutreachOutcome }[]> {
  const rows = await db
    .select({
      targetId: sql<string>`${domainEvent.payload}->>'targetId'`,
      outcome: sql<string>`${domainEvent.payload}->>'outcome'`,
    })
    .from(domainEvent)
    // Only people still on the list: a forgotten person's outcomes stay as history, unlisted here.
    .innerJoin(
      outreachTarget,
      and(
        eq(outreachTarget.candidateId, candidateId),
        sql`${outreachTarget.id}::text = ${domainEvent.payload}->>'targetId'`,
      ),
    )
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, "outreach.outcome"),
        eq(domainEvent.aggregate, `application:${applicationId}`),
      ),
    )
    .orderBy(domainEvent.occurredAt, domainEvent.id);
  return rows.flatMap((r) =>
    (OUTREACH_OUTCOMES as readonly string[]).includes(r.outcome)
      ? [{ targetId: r.targetId, outcome: r.outcome as OutreachOutcome }]
      : [],
  );
}
