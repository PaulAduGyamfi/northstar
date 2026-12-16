import { type CandidateId, MAX_ATTENTION_PER_PUSH } from "@northstar/domain";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import type { PushCounts } from "./push-notify-write.js";
import { pushNotification, pushNotificationResult } from "./push-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// "Needs your attention" pushes (NS-374 item 23): things that wait for Paul and would otherwise
// show only when he opens Status or the Inbox. Read from events already stored, claimed once per
// event before any push goes out, all of one push's events in one transaction, and never more than
// one such push an hour, so a bad hour is one notification, not twenty. Ids and counts only leave
// this file.

// An event's one claim: once, ever, whichever push covered it.
export const attentionNotifyKey = (eventId: string): string => `attention_event:${eventId}:notify`;

// How recent an event must be to be pushed, by the Gate's clock: an older one is never pushed, so
// turning notifications on (or back on) sends no backlog.
export const ATTENTION_PUSH_WINDOW_HOURS = 24;

// The least time between two attention pushes, by the database clock that stamps claims. Events
// that arrive in between wait unclaimed for the next push (still inside the window).
export const ATTENTION_PUSH_GAP_MINUTES = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Rows<T> = { rows: T[] };

// What needs Paul, as one rule over `domain_event e`:
// - stuck work (a dead letter), except a push that didn't arrive (`push.notify`): pushing about a
//   failed push could loop, and Status already lists it;
// - an email that may change an application, waiting for his yes or no in the Inbox (but one that
//   may confirm it, which has its own push in immediate mode, NS-406);
// - an application package stopped for him, except "apply on the job site yourself", which he
//   already sees on the application and which isn't Northstar asking him for anything;
// - a Google sign-in that broke.
function attentionRule(candidateId: CandidateId, proposals: boolean): SQL {
  return sql`e.candidate_id = ${candidateId}
    and e.occurred_at > northstar_gate_now() - make_interval(hours => ${ATTENTION_PUSH_WINDOW_HOURS})
    and (
      (e.type = 'dead_letter.recorded' and coalesce(e.payload ->> 'kind', '') <> 'push.notify')
      -- Scheduled delivery counts unchecked proposals here. Immediate delivery handles them separately.
      or (e.type = 'mail.status_proposed' and (${proposals}::boolean or coalesce(e.payload ->> 'to', '') <> 'confirmed'))
      or (e.type = 'package.needs_human' and (e.payload -> 'reasons' -> 'apply_by_hand') is null)
      or e.type = 'google.grant_broken'
    )
    and not exists (
      select 1 from push_notification p
      where p.candidate_id = e.candidate_id
        and p.item_key = 'attention_event:' || e.id::text || ':notify'
    )`;
}

// Whether an attention push went out within the gap: any attention claim that recent.
function recentPush(candidateId: CandidateId): SQL {
  return sql`exists (
    select 1 from push_notification p
    where p.candidate_id = ${candidateId}
      and p.item_key like 'attention_event:%'
      and p.created_at > now() - make_interval(mins => ${ATTENTION_PUSH_GAP_MINUTES})
  )`;
}

// The candidate's events that need him, with no claim yet, oldest first, at most one push's worth.
// Empty while an attention push went out within the gap.
export async function readAttentionToNotify(
  db: Db,
  candidateId: CandidateId,
  proposals = false,
): Promise<Array<{ eventId: string }>> {
  return inSpan("db.push.read_attention", {}, async (span) => {
    const { rows } = (await db.execute(sql`
      select e.id::text as "eventId"
      from domain_event e
      where ${attentionRule(candidateId, proposals)}
        and not ${recentPush(candidateId)}
      order by e.occurred_at asc, e.id asc
      limit ${MAX_ATTENTION_PER_PUSH}
    `)) as unknown as Rows<{ eventId: string }>;
    const found = rows.filter((r) => UUID.test(r.eventId));
    span.setAttribute("northstar.push.attention", found.length);
    return found;
  });
}

// Takes one claim per event for one push, all or nothing, only for events the rule still holds
// and only when no attention push went out within the gap, both checked again under a
// per-candidate lock, so two passes at once can't both push. The caller pushes once, counting what
// came back.
export async function claimAttentionNotifications(
  db: Db,
  candidateId: CandidateId,
  eventIds: readonly string[],
  proposals = false,
): Promise<Array<{ notificationId: string; eventId: string }>> {
  const wanted = [...new Set(eventIds)].filter((id) => UUID.test(id));
  if (wanted.length === 0) return [];
  return inSpan("db.push.claim_attention", { "northstar.push.asked": wanted.length }, (span) =>
    db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`attention_push:${candidateId}`}))`,
      );
      const { rows } = (await tx.execute(sql`
        select e.id::text as "eventId"
        from domain_event e
        where ${attentionRule(candidateId, proposals)}
          and not ${recentPush(candidateId)}
          and e.id in (${sql.join(
            wanted.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
        order by e.occurred_at asc, e.id asc
        limit ${MAX_ATTENTION_PER_PUSH}
      `)) as unknown as Rows<{ eventId: string }>;
      const toClaim = rows.map((r) => r.eventId);
      if (toClaim.length === 0) {
        span.setAttribute("northstar.push.claimed", 0);
        return [];
      }
      const inserted = await tx
        .insert(pushNotification)
        .values(toClaim.map((id) => ({ candidateId, itemKey: attentionNotifyKey(id) })))
        .onConflictDoNothing({ target: [pushNotification.candidateId, pushNotification.itemKey] })
        .returning({ id: pushNotification.id, itemKey: pushNotification.itemKey });
      const byKey = new Map(inserted.map((r) => [r.itemKey, r.id]));
      const claimed = toClaim.flatMap((eventId) => {
        const notificationId = byKey.get(attentionNotifyKey(eventId));
        return notificationId ? [{ notificationId, eventId }] : [];
      });
      span.setAttribute("northstar.push.claimed", claimed.length);
      return claimed;
    }),
  );
}

// A caller's claims don't name the events they were taken for, or were already recorded in part:
// a bug in the caller, never recorded on the wrong claim.
export class AttentionClaimMismatch extends Error {
  override readonly name = "AttentionClaimMismatch";
}

const WORDS = {
  sent: "Sent you a notification: things need your attention",
  failed: "Couldn't deliver a notification about things that need your attention",
} as const;

// What one attention push came to, recorded once for every claim it covered, with one event on
// Paul's own aggregate (it names no one item): `push.sent` when at least one browser took it, else
// `push.not_delivered`. A repeat stores nothing; claims that aren't this candidate's for the events
// they are paired with, or a set recorded in part, are refused (AttentionClaimMismatch).
export async function recordAttentionPushResult(
  db: Db,
  input: {
    candidateId: CandidateId;
    covered: ReadonlyArray<{ notificationId: string; eventId: string }>;
  } & PushCounts,
): Promise<{ recorded: boolean }> {
  const outcome = input.sent > 0 ? "sent" : "failed";
  const [first] = input.covered;
  if (!first) return { recorded: false };
  return inSpan(
    "db.push.attention_result",
    { "northstar.push.outcome": outcome, "northstar.push.covered": input.covered.length },
    (span) =>
      db.transaction(async (tx) => {
        const ids = input.covered.map((c) => c.notificationId);
        const claims = await tx
          .select({ id: pushNotification.id, itemKey: pushNotification.itemKey })
          .from(pushNotification)
          .where(
            and(
              eq(pushNotification.candidateId, input.candidateId),
              inArray(pushNotification.id, ids),
            ),
          );
        const keyOf = new Map(claims.map((c) => [c.id, c.itemKey]));
        if (
          new Set(ids).size !== ids.length ||
          input.covered.some((c) => keyOf.get(c.notificationId) !== attentionNotifyKey(c.eventId))
        ) {
          throw new AttentionClaimMismatch("claims don't match their events");
        }
        const rows = await tx
          .insert(pushNotificationResult)
          .values(
            input.covered.map((c) => ({
              candidateId: input.candidateId,
              notificationId: c.notificationId,
              outcome,
              sentCount: input.sent,
              goneCount: input.gone,
              rejectedCount: input.rejected,
            })),
          )
          .onConflictDoNothing({ target: pushNotificationResult.notificationId })
          .returning({ createdAt: pushNotificationResult.createdAt });
        const [row] = rows;
        if (!row) return { recorded: false };
        if (rows.length !== input.covered.length) {
          throw new AttentionClaimMismatch("claims already recorded in part");
        }
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `candidate:${input.candidateId}`,
          type: outcome === "sent" ? "push.sent" : "push.not_delivered",
          actor: "system",
          // Fixed words only (db.md): the feed shows this line as it is.
          reason: WORDS[outcome],
          payload: {
            notificationId: first.notificationId,
            items: input.covered.length,
            sent: input.sent,
            gone: input.gone,
            rejected: input.rejected,
          },
          idempotencyKey: `push_notification:${first.notificationId}:result`,
          at: row.createdAt,
        });
        return { recorded: true };
      }),
  );
}
