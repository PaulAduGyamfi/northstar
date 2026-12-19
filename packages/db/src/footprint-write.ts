import {
  type CandidateId,
  type FootprintEntry,
  type FootprintLinkProblem,
  footprintLinkProblem,
  isFootprintSite,
  isFootprintStatus,
} from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { profileFootprint } from "./footprint-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// The profile footprint checklist (NS-555, VIS-001/002): the only writer and reader of
// profile_footprint. A link is the candidate's own profile address: never in an event, span or
// error. Northstar never fetches one.

// Each site's current status and link, the newest row per site; sites never saved are left out
// (footprintRows counts them missing).
export async function readFootprint(
  db: Pick<Db, "selectDistinctOn">,
  candidateId: CandidateId,
): Promise<FootprintEntry[]> {
  const rows = await db
    .selectDistinctOn([profileFootprint.site], {
      site: profileFootprint.site,
      status: profileFootprint.status,
      link: profileFootprint.link,
    })
    .from(profileFootprint)
    .where(eq(profileFootprint.candidateId, candidateId))
    .orderBy(profileFootprint.site, desc(profileFootprint.position));
  // A row the domain no longer knows is left out, never shown raw.
  return rows.flatMap((r) =>
    isFootprintSite(r.site) && isFootprintStatus(r.status)
      ? [{ site: r.site, status: r.status, link: r.link }]
      : [],
  );
}

// Stores one site's status and link as its current one. The same status and link store nothing.
export async function setFootprint(
  db: Db,
  input: { candidateId: CandidateId; entry: FootprintEntry },
): Promise<{ ok: true; saved: boolean } | { ok: false; problem: FootprintLinkProblem }> {
  const { site, status, link } = input.entry;
  const problem = footprintLinkProblem(site, status, link);
  if (problem !== null) return { ok: false, problem };
  try {
    return await inSpan("profile.footprint_set", { site, status }, (span) =>
      db.transaction(async (tx) => {
        const [current] = await tx
          .select({ status: profileFootprint.status, link: profileFootprint.link })
          .from(profileFootprint)
          .where(
            and(
              eq(profileFootprint.candidateId, input.candidateId),
              eq(profileFootprint.site, site),
            ),
          )
          .orderBy(desc(profileFootprint.position))
          .limit(1);
        if (current?.status === status && current.link === link)
          return { ok: true, saved: false } as const;
        const [row] = await tx
          .insert(profileFootprint)
          .values({ candidateId: input.candidateId, site, status, link })
          .returning({ id: profileFootprint.id, createdAt: profileFootprint.createdAt });
        if (!row) throw new Error("profile_footprint insert returned no row");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `profile_footprint:${row.id}`,
          type: "profile.footprint_set",
          actor: "user",
          // Fixed words only: never the link.
          reason: "You updated where recruiters can find you",
          payload: { site, status },
          idempotencyKey: `profile_footprint:${row.id}`,
          at: row.createdAt,
        });
        return { ok: true, saved: true } as const;
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters (the link).
    throw new Error("profile.footprint_set failed");
  }
}
