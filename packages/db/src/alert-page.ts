import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { alertSince } from "./linkedin-alerts.js";
import { readClosedJobIds } from "./liveness-write.js";
import { alertLead } from "./schema.js";

const PAGE_SIZE = 20;

// A local discovery list, separate from the employer queue. Only the owner's
// last 30 days of normalized leads. No link or text from the Gmail envelope.
export async function readAlertPage(db: Db, owner: CandidateId, now: Date, page: number) {
  const rows = await db
    .select({
      title: alertLead.title,
      company: alertLead.company,
      location: alertLead.location,
      seen: alertLead.lastSeen,
      jobId: alertLead.jobId,
      postingId: alertLead.postingId,
    })
    .from(alertLead)
    .where(
      and(
        eq(alertLead.candidateId, owner),
        gte(alertLead.lastSeen, alertSince(now)),
        lte(alertLead.lastSeen, now),
        sql`${alertLead.postingId} ~ '^[1-9][0-9]{0,19}$'`,
      ),
    )
    .orderBy(desc(alertLead.lastSeen), desc(alertLead.postingId))
    .offset((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE + 1);
  const visible = rows.slice(0, PAGE_SIZE);
  const closed = await readClosedJobIds(
    db,
    owner,
    visible.flatMap((row) => (row.jobId ? [row.jobId] : [])),
  );
  return {
    more: rows.length > PAGE_SIZE,
    jobs: visible.map((row) => ({ ...row, closed: row.jobId !== null && closed.has(row.jobId) })),
  };
}
