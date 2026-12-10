import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import {
  AttentionClaimMismatch,
  attentionNotifyKey,
  claimAttentionNotifications,
  readAttentionToNotify,
  recordAttentionPushResult,
} from "./push-attention-write.js";
import { readStalePushClaims } from "./push-notify-write.js";
import { pushNotification } from "./push-schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// "Needs your attention" pushes (NS-374 item 23) on PGlite: which stored events count, the claim
// all or nothing, the hour between pushes and the one result per push. Events are written straight
// to the log with synthetic payloads in their producers' shapes.

// The Gate's clock for these tests: an hour after the events below.
const NOW = new Date("2026-11-25T12:00:00Z");
const AT = new Date("2026-11-25T11:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const gateNow = (at: Date) =>
  db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
  await gateNow(NOW);
});
afterEach(() => close());

// One stored event of a type and payload, at a time; its id.
async function event(
  type: string,
  payload: Record<string, unknown>,
  at: Date = AT,
  forCandidate: string = candidateId,
): Promise<string> {
  const id = randomUUID();
  await db.insert(domainEvent).values({
    id,
    candidateId: forCandidate,
    aggregate: `test:${id}`,
    type,
    actor: "system",
    reason: "test",
    inputsSummary: "test",
    payload,
    links: [],
    idempotencyKey: `test:${id}`,
    occurredAt: at,
  });
  return id;
}

const letter = (kind: string) =>
  event("dead_letter.recorded", { deadLetterId: randomUUID(), kind, reasonCode: "x", attempts: 1 });

describe("what needs Paul's attention", () => {
  it("lists stuck work, an email to decide, a stopped package and a broken Google sign-in, oldest first", async () => {
    const a = await event("google.grant_broken", {}, new Date("2026-11-25T10:00:00Z"));
    const b = await letter("pipeline.job");
    const c = await event("mail.status_proposed", { applicationId: randomUUID() });
    const d = await event("package.needs_human", { reasons: { no_contact: 1 } });
    const listed = (await readAttentionToNotify(db, candidateId)).map((r) => r.eventId);
    expect(listed[0]).toBe(a);
    expect(new Set(listed)).toEqual(new Set([a, b, c, d]));
  });

  it("never lists a push that didn't arrive, an apply-it-yourself stop or other events", async () => {
    await letter("push.notify");
    await event("package.needs_human", { reasons: { apply_by_hand: 1 } });
    await event("push.sent", {});
    await event("job.fresh_alert", {});
    expect(await readAttentionToNotify(db, candidateId)).toEqual([]);
  });

  it("never lists an email that may confirm an application, which has its own push (NS-406)", async () => {
    await event("mail.status_proposed", { applicationId: randomUUID(), to: "confirmed" });
    const other = await event("mail.status_proposed", {
      applicationId: randomUUID(),
      to: "rejected",
    });
    expect((await readAttentionToNotify(db, candidateId)).map((r) => r.eventId)).toEqual([other]);
  });

  it("never lists an event over a day old by the Gate's clock", async () => {
    await letter("pipeline.job");
    await gateNow(new Date(AT.getTime() + 24 * 3_600_000 + 60_000));
    expect(await readAttentionToNotify(db, candidateId)).toEqual([]);
  });

  it("never lists another candidate's events", async () => {
    const other = (await seedApplication(db, "queued")).candidateId;
    await event("google.grant_broken", {}, AT, other);
    expect(await readAttentionToNotify(db, candidateId)).toEqual([]);
  });
});

describe("claiming an attention push", () => {
  it("claims every listed event once, and a second claim takes none", async () => {
    const ids = [await letter("pipeline.job"), await event("google.grant_broken", {})];
    const first = await claimAttentionNotifications(db, candidateId, ids);
    const second = await claimAttentionNotifications(db, candidateId, ids);
    expect([
      first.map((c) => c.eventId).sort(),
      second,
      await readAttentionToNotify(db, candidateId),
    ]).toEqual([[...ids].sort(), [], []]);
  });

  it("claims nothing within an hour of the last attention push, and lists nothing meanwhile", async () => {
    await claimAttentionNotifications(db, candidateId, [await letter("pipeline.job")]);
    const later = await event("google.grant_broken", {});
    expect([
      await readAttentionToNotify(db, candidateId),
      await claimAttentionNotifications(db, candidateId, [later]),
    ]).toEqual([[], []]);
  });

  it("lists and claims again once the last attention push is over an hour old", async () => {
    const old = await letter("pipeline.job");
    await db.insert(pushNotification).values({
      candidateId,
      itemKey: attentionNotifyKey(old),
      createdAt: new Date(Date.now() - 61 * 60_000),
    });
    const later = await event("google.grant_broken", {});
    expect([
      await readAttentionToNotify(db, candidateId),
      (await claimAttentionNotifications(db, candidateId, [later])).map((c) => c.eventId),
    ]).toEqual([[{ eventId: later }], [later]]);
  });

  it("claims only events the rule holds, never one a caller names outside it", async () => {
    const kept = await letter("pipeline.job");
    const outside = await letter("push.notify");
    const claimed = await claimAttentionNotifications(db, candidateId, [kept, outside, "x"]);
    expect(claimed.map((c) => c.eventId)).toEqual([kept]);
  });

  it("stores the claim under the event's own key, which the database accepts", async () => {
    const id = await letter("pipeline.job");
    const [claim] = await claimAttentionNotifications(db, candidateId, [id]);
    const rows = await db.select({ itemKey: pushNotification.itemKey }).from(pushNotification);
    expect([claim?.eventId, rows.map((r) => r.itemKey)]).toEqual([
      id,
      [`attention_event:${id}:notify`],
    ]);
  });
});

describe("a lost attention push", () => {
  it("is reported once, under its first claim, whatever it counted", async () => {
    const covered = await claimAttentionNotifications(db, candidateId, [
      await letter("pipeline.job"),
      await letter("jobs.poll"),
      await event("google.grant_broken", {}),
    ]);
    // Twenty minutes later by the Gate's clock: past the 15-minute lease.
    await gateNow(new Date(Date.now() + 20 * 60_000));
    const stale = await readStalePushClaims(db, candidateId);
    const lowest = covered.map((c) => c.notificationId).sort()[0];
    expect([covered.length, stale.map((c) => c.notificationId)]).toEqual([3, [lowest]]);
  });
});

describe("recording an attention push", () => {
  it("records one result per claim and one event on Paul's own aggregate, once", async () => {
    const covered = await claimAttentionNotifications(db, candidateId, [
      await letter("pipeline.job"),
      await event("google.grant_broken", {}),
    ]);
    const counts = { sent: 1, gone: 0, rejected: 0 };
    const first = await recordAttentionPushResult(db, { candidateId, covered, ...counts });
    const again = await recordAttentionPushResult(db, { candidateId, covered, ...counts });
    const { rows } = (await db.execute(sql`
      select aggregate, type, reason from domain_event where type like 'push.%'
    `)) as unknown as { rows: Array<{ aggregate: string; type: string; reason: string }> };
    const { rows: results } = (await db.execute(sql`
      select count(*)::int as n from push_notification_result
    `)) as unknown as { rows: Array<{ n: number }> };
    expect([first, again, rows, results[0]?.n]).toEqual([
      { recorded: true },
      { recorded: false },
      [
        {
          aggregate: `candidate:${candidateId}`,
          type: "push.sent",
          reason: "Sent you a notification: things need your attention",
        },
      ],
      2,
    ]);
  });

  it("records a push no browser took as not delivered", async () => {
    const covered = await claimAttentionNotifications(db, candidateId, [await letter("jobs.poll")]);
    await recordAttentionPushResult(db, { candidateId, covered, sent: 0, gone: 0, rejected: 1 });
    const { rows } = (await db.execute(sql`
      select type from domain_event where type like 'push.%'
    `)) as unknown as { rows: Array<{ type: string }> };
    expect(rows).toEqual([{ type: "push.not_delivered" }]);
  });

  it("refuses claims paired with the wrong events", async () => {
    const [claim] = await claimAttentionNotifications(db, candidateId, [
      await letter("pipeline.job"),
    ]);
    if (!claim) throw new Error("no claim");
    await expect(
      recordAttentionPushResult(db, {
        candidateId,
        covered: [{ notificationId: claim.notificationId, eventId: randomUUID() }],
        sent: 1,
        gone: 0,
        rejected: 0,
      }),
    ).rejects.toBeInstanceOf(AttentionClaimMismatch);
  });
});
