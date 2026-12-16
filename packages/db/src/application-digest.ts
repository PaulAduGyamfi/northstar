import { type CandidateId, MAX_WAITING_MORE } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import type { Db } from "./db.js";
import { claimApprovalNotifications } from "./push-approval-write.js";
import {
  appliedNotifyKey,
  confirmedNotifyKey,
  readAppliedToNotify,
  readConfirmedToNotify,
} from "./push-event-write.js";
import { pushNotification } from "./push-schema.js";
import { candidate } from "./schema.js";

// Serialize only claims for the same candidate. Browser sends always happen after commit.
async function lock(db: Db, id: CandidateId) {
  await db.select({ id: candidate.id }).from(candidate).where(eq(candidate.id, id)).for("update");
}

export function claimApplicationDigest(db: Db, id: CandidateId, ids: string[]) {
  return db.transaction(async (tx) => {
    await lock(tx, id);
    const [last] = await tx
      .select({ id: pushNotification.id })
      .from(pushNotification)
      .innerJoin(
        approvalRequest,
        and(
          eq(approvalRequest.candidateId, id),
          sql`${pushNotification.itemKey} = 'approval_request:' || ${approvalRequest.id}::text || ':notify'`,
        ),
      )
      .where(
        and(
          eq(pushNotification.candidateId, id),
          eq(approvalRequest.kind, "application_package"),
          sql`${pushNotification.createdAt} > northstar_gate_now()-interval '1 hour'`,
        ),
      )
      .limit(1);
    if (last) return [];
    return claimApprovalNotifications(tx, id, ids.slice(0, MAX_WAITING_MORE));
  });
}

export function claimEveningDigest(db: Db, id: CandidateId, zone: string) {
  return db.transaction(async (tx) => {
    await lock(tx, id);
    const now = sql`(northstar_gate_now() at time zone ${zone})`;
    const [due] = await tx
      .select({ id: candidate.id })
      .from(candidate)
      .where(
        and(
          eq(candidate.id, id),
          sql`extract(hour from ${now}) >= 19 and not exists(select 1 from push_notification n where n.candidate_id=${id}
      and (n.item_key like 'application_submitted:%' or n.item_key like 'application_confirmed:%')
      and (n.created_at at time zone ${zone})::date=${now}::date)`,
        ),
      )
      .limit(1);
    if (!due) return [];
    const sent = await readAppliedToNotify(tx, id, 1000);
    const confirmed = await readConfirmedToNotify(tx, id, 1000, true);
    const events = [
      ...sent.map(({ applicationId }) => ({
        key: appliedNotifyKey(applicationId),
        subject: { appliedApplicationId: applicationId },
      })),
      ...confirmed
        .filter((c) => c.checked)
        .map(({ applicationId }) => ({
          key: confirmedNotifyKey(applicationId),
          subject: { confirmedApplicationId: applicationId },
        })),
    ];
    if (!events.length) return [];
    const rows = await tx
      .insert(pushNotification)
      .values(events.map((e) => ({ candidateId: id, itemKey: e.key })))
      .returning({ id: pushNotification.id, key: pushNotification.itemKey });
    const byKey = new Map(rows.map((r) => [r.key, r.id]));
    return events.map((e) => {
      const notificationId = byKey.get(e.key);
      if (!notificationId) throw Error("Incomplete digest claim");
      return { notificationId, subject: e.subject };
    });
  });
}
