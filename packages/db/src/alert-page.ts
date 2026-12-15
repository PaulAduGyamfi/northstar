import { type CandidateId, employerJobUrl } from "@northstar/domain";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "./db.js";
import { visibleListings } from "./linkedin-alerts.js";
import { readClosedJobIds } from "./liveness-write.js";
import { alertLead } from "./schema.js";

const PAGE_SIZE = 20;

// Store only a link supplied by the user. Check the match and ownership in the
// same UPDATE so a concurrent employer match takes priority.
export async function setAlertEmployerUrl(
  db: Db,
  owner: CandidateId,
  postingId: string,
  url: string,
  now: Date,
): Promise<boolean> {
  const employerUrl = typeof url === "string" ? employerJobUrl(url) : null;
  if (!employerUrl) return false;
  const [saved] = await db
    .update(alertLead)
    .set({ employerUrl })
    .where(
      and(visibleListings(owner, now), eq(alertLead.postingId, postingId), isNull(alertLead.jobId)),
    )
    .returning({ postingId: alertLead.postingId });
  return saved !== undefined;
}

// One row per owner and posting ID. A live progress read needs no job IDs or text.
export async function countAlertListings(db: Db, owner: CandidateId, now: Date) {
  const [row] = await db.select({ n: count() }).from(alertLead).where(visibleListings(owner, now));
  return row?.n ?? 0;
}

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
    .where(visibleListings(owner, now))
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
