import { randomUUID } from "node:crypto";
import { type CandidateId, WorkSample } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";

export async function readWorkSamples(db: Db, candidateId: CandidateId) {
  try {
    const result = (await db.execute(sql`select s.id,s.sample from growth_work_sample s
      where s.candidate_id=${candidateId} and not exists
        (select 1 from growth_work_sample_removal r where r.sample_id=s.id)
      order by s.created_at desc,s.id`)) as unknown as { rows: { id: string; sample: unknown }[] };
    return result.rows.map((r) => ({ id: r.id, sample: WorkSample.parse(r.sample) }));
  } catch {
    throw Error("work_samples.read failed");
  }
}

type Change =
  | { action: "add"; requestId: string; sample: WorkSample }
  | { action: "remove"; id: string };

export async function changeWorkSample(db: Db, candidateId: CandidateId, change: Change) {
  return inSpan("growth.work_sample", { action: change.action }, async (span) => {
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select id from candidate where id=${candidateId} for update`);
        const current = await readWorkSamples(tx, candidateId);
        const id = change.action === "add" ? randomUUID() : change.id;
        if (change.action === "add") {
          const sample = WorkSample.parse(change.sample);
          if (current.some((row) => JSON.stringify(row.sample) === JSON.stringify(sample)))
            return "unchanged" as const;
          if (current.some((row) => sample.url && row.sample.url === sample.url))
            return "duplicate" as const;
          if (current.length >= 50) return "limit" as const;
          // An old request must never bring back a removed sample.
          const added =
            (await tx.execute(sql`insert into growth_work_sample(id,candidate_id,request_id,sample)
            values(${id},${candidateId},${change.requestId},${JSON.stringify(sample)}::jsonb)
            on conflict(candidate_id,request_id) do nothing returning id`)) as unknown as {
              rows: unknown[];
            };
          if (!added.rows.length) return "stale" as const;
        } else {
          if (!current.some((row) => row.id === id)) return "unchanged" as const;
          await tx.execute(
            sql`insert into growth_work_sample_removal(candidate_id,sample_id) values(${candidateId},${id})`,
          );
        }
        await appendEvent(tx, span, {
          candidateId,
          aggregate: `work_sample:${id}`,
          actor: "user",
          type: change.action === "add" ? "growth.sample_added" : "growth.sample_removed",
          reason: change.action === "add" ? "Added a work sample" : "Removed a work sample",
          payload: { id },
          idempotencyKey: `work-sample:${change.action}:${id}`,
          at: new Date(),
        });
        return "changed" as const;
      });
    } catch {
      throw Error("work_samples.write failed");
    }
  });
}
