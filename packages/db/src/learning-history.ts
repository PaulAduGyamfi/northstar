import { createHash } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import {
  type Mode,
  type Proposal,
  proposal,
  review,
  type Snapshot,
  snapshot,
  tierFor,
} from "@northstar/evidence";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

type Row = { id: string; body: Snapshot };
type ReadDb = Pick<Db, "execute">;
async function latest(db: ReadDb, candidateId: CandidateId) {
  const result = (await db.execute(sql`select distinct on (source_kind,external_id) id,body
from growth_evidence_history where candidate_id=${candidateId}
order by source_kind,external_id,position desc`)) as unknown as { rows: Row[] };
  return result.rows.map(({ id, body }) => ({ id, body: snapshot.parse(body) }));
}
export async function learningHistory(db: ReadDb, candidateId: CandidateId) {
  try {
    return (await latest(db, candidateId)).filter(
      (x) => x.body.confirmationState === "confirmed" || x.body.confirmationState === "pending",
    );
  } catch {
    throw Error("Evidence unavailable");
  }
}
export type EvidenceChange =
  | { action: "propose"; checkedOwnership?: boolean; items: { item: Proposal; mode: Mode }[] }
  | { action: "review"; id: string; skills: string[] }
  | { action: "remove"; id: string };
export async function changeLearning(db: Db, candidateId: CandidateId, change: EvidenceChange) {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select id from candidate where id=${candidateId} for update`);
      const current = await latest(tx, candidateId);
      const writes: Snapshot[] = [];
      if (change.action === "propose") {
        if (change.items.length < 1 || change.items.length > 100) return "limit" as const;
        const keys = new Map(
          current.map((r) => [
            JSON.stringify([r.body.sourceKind, r.body.externalId]),
            r.body.contentHash,
          ]),
        );
        const batch = new Map<string, string>();
        for (const { item, mode } of change.items) {
          const p = proposal.parse(item),
            key = JSON.stringify([p.sourceKind, p.externalId]);
          const contentHash = createHash("sha256")
            .update(JSON.stringify([p, mode]))
            .digest("hex");
          if (batch.has(key) && batch.get(key) !== contentHash) return "stale" as const;
          batch.set(key, contentHash);
          if (keys.get(key) === contentHash) continue;
          // An unchanged public lookup must not drop a previous ownership check.
          if (
            mode === "public_record" &&
            !change.checkedOwnership &&
            keys.get(key) ===
              createHash("sha256")
                .update(JSON.stringify([p, "verified"]))
                .digest("hex")
          )
            continue;
          keys.set(key, contentHash);
          writes.push(
            snapshot.parse({
              ...p,
              candidateId,
              contentHash,
              attributionMode: mode,
              evidenceTier: tierFor(p, mode),
              confirmationState: "pending",
              confirmedSkills: [],
            }),
          );
        }
        if (keys.size > 1000) return "limit" as const;
      } else {
        const prior = current.find((r) => r.id === change.id)?.body;
        if (!prior || !["pending", "confirmed"].includes(prior.confirmationState))
          return "stale" as const;
        if (change.action === "review") {
          if (
            prior.confirmationState !== "pending" ||
            change.skills.some((s) => !prior.skills.includes(s))
          )
            return "stale" as const;
          writes.push(review(prior, change.skills));
        } else writes.push({ ...prior, confirmationState: "rejected", confirmedSkills: [] });
      }
      for (const body of writes)
        await tx.execute(sql`insert into growth_evidence_history(candidate_id,source_kind,external_id,body)
values(${candidateId},${body.sourceKind},${body.externalId},${JSON.stringify(body)}::jsonb)`);
      return writes.length ? ("changed" as const) : ("unchanged" as const);
    });
  } catch {
    throw Error("Evidence write failed");
  }
}
