import { randomUUID } from "node:crypto";
import {
  APPROVAL_PUSH_WINDOW_HOURS,
  type Db,
  decideApprovals,
  fileAnswerDraft,
  type LivePushSubscription,
  listOpenDeadLetters,
  MAX_APPROVAL_PUSHES_PER_PASS,
  readEventsAfter,
  requestApproval,
  setKillSwitch,
  subscribePush,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, MAX_WAITING_MORE, type PushPayload } from "@northstar/domain";
import { PushError, PushHeldBack, type PushResult } from "@northstar/gateways";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbNotifyPorts } from "../notify-ports.js";
import { type NotifyPorts, notifyPass } from "./notify.js";
import { pushApprovals } from "./notify-approvals.js";

// The notifier's approval step (NS-204 slice 2) on the real write paths (PGlite), with the push
// service faked: nothing leaves the process. Synthetic requests and invented keys only.

const NOW = new Date("2026-11-25T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let clock: Date;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  clock = NOW;
  await setGateClock(db, clock);
});
afterEach(() => close());

// A synthetic reply request waiting for Paul, a second after the one before, so they keep order.
async function waiting(): Promise<string> {
  clock = new Date(clock.getTime() + 1000);
  await setGateClock(db, clock);
  const r = await requestApproval(db, {
    candidateId,
    kind: "email_reply",
    subject: `application:${randomUUID()}`,
    contentSha256: "a".repeat(64),
    facts: null,
    actor: "agent:inbox",
    idempotencyKey: randomUUID(),
  });
  if (!r.ok) throw new Error(r.error.kind);
  return r.value.requestId;
}

// A browser that turned notifications on (an invented key, never a real device's).
const subscribe = (device = "device-1") =>
  subscribePush(db, candidateId, {
    endpoint: `https://fcm.googleapis.com/fcm/send/${device}`,
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  });

type Sent = { endpoint: string; payload: PushPayload };

// The real ports with the push service faked: each push is recorded and answered `answer`.
function ports(answer: PushResult | Error = "sent"): { ports: NotifyPorts; sent: Sent[] } {
  const sent: Sent[] = [];
  const base = dbNotifyPorts(db, null);
  return {
    sent,
    ports: {
      ...base,
      send: async (_candidate, subscription: LivePushSubscription, payload: PushPayload) => {
        sent.push({ endpoint: subscription.endpoint, payload });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

const pushEvents = async () =>
  (await readEventsAfter(db, candidateId, 0n, 500))
    .map((e) => e.event)
    .filter((e) => e.type === "push.sent" || e.type === "push.not_delivered")
    .map((e) => [e.type, e.aggregate]);

const letters = async () =>
  (await listOpenDeadLetters(db, candidateId))
    .filter((l) => l.kind === "push.notify")
    .map((l) => [l.reasonCode, l.subject]);

const payloads = (sent: Sent[]) => sent.map((s) => s.payload);

describe("notifyPass for requests waiting in the Queue (NS-204 slice 2)", () => {
  it("pushes a waiting request once to each browser, by its id and kind only, even when the pass runs twice", async () => {
    const requestId = await waiting();
    await subscribe("device-1");
    await subscribe("device-2");
    const { ports: p, sent } = ports();
    const first = await notifyPass(p, candidateId);
    const second = await notifyPass(p, candidateId);
    const payload = { v: 1, kind: "approval", id: requestId, request: "email_reply" };
    expect([first.notified, second.notified, payloads(sent), await pushEvents()]).toEqual([
      1,
      0,
      [payload, payload],
      [["push.sent", `approval:${requestId}`]],
    ]);
  });

  it("pushes the first five alone and the rest in one overflow push, then nothing more", async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_APPROVAL_PUSHES_PER_PASS + 3; i++) ids.push(await waiting());
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([payloads(sent), await pushEvents()]).toEqual([
      [
        ...ids
          .slice(0, MAX_APPROVAL_PUSHES_PER_PASS)
          .map((id) => ({ v: 1, kind: "approval", id, request: "email_reply" })),
        { v: 1, kind: "approvals_waiting", more: 3 },
      ],
      [
        ...ids.slice(0, MAX_APPROVAL_PUSHES_PER_PASS).map((id) => ["push.sent", `approval:${id}`]),
        ["push.sent", `candidate:${candidateId}`],
      ],
    ]);
  });

  it("never pushes a request Paul already decided", async () => {
    const requestId = await waiting();
    await decideApprovals(db, { candidateId, requestIds: [requestId], decision: "approve" });
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect(sent).toEqual([]);
  });

  it("claims nothing while push is switched off, then pushes once it is back on", async () => {
    await waiting();
    await subscribe();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "push",
      enabled: false,
      actor: "user",
      reason: "Testing quiet",
    });
    const { ports: p, sent } = ports();
    const off = await notifyPass(p, candidateId);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "push",
      enabled: true,
      actor: "user",
      reason: "Back on",
    });
    await notifyPass(p, candidateId);
    expect([off.idle, sent.length]).toEqual(["switched_off", 1]);
  });

  it("stops once the breaker holds a request's every push back, so the rest wait unclaimed", async () => {
    await waiting();
    await waiting();
    await subscribe();
    const held = ports(new PushHeldBack("breaker", null));
    await notifyPass(held.ports, candidateId);
    const working = ports();
    await notifyPass(working.ports, candidateId);
    expect([
      held.sent.length,
      (await letters()).map(([code]) => code),
      working.sent.length,
    ]).toEqual([1, ["push_paused"], 1]);
  });

  it("turns an overflow push no browser took into one not_delivered letter, never sent again", async () => {
    for (let i = 0; i < MAX_APPROVAL_PUSHES_PER_PASS + 2; i++) await waiting();
    await subscribe();
    // The pushes of their own go out; only the overflow push fails.
    const sent: Sent[] = [];
    const base = ports().ports;
    const p: NotifyPorts = {
      ...base,
      send: async (_c, subscription, payload) => {
        sent.push({ endpoint: subscription.endpoint, payload });
        if (payload.kind === "approvals_waiting") throw new PushError("answered 503", 503);
        return "sent";
      },
    };
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([
      sent.filter((s) => s.payload.kind === "approvals_waiting").length,
      await letters(),
      (await pushEvents()).at(-1),
    ]).toEqual([
      1,
      [["not_delivered", `candidate:${candidateId}`]],
      ["push.not_delivered", `candidate:${candidateId}`],
    ]);
  });

  it("reports a request's claim left without a result as outcome_unknown on the request, once", async () => {
    const requestId = await waiting();
    await subscribe();
    const { ports: p, sent } = ports();
    await p.claimApproval(candidateId, requestId);
    // Twenty minutes past the real clock (claims are stamped by now()): past the 15-minute lease.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    await notifyPass(p, candidateId);
    await notifyPass(p, candidateId);
    expect([await letters(), sent]).toEqual([[["outcome_unknown", `approval:${requestId}`]], []]);
  });
});

describe("notifyPass's approval step at its edges (NS-204 slice 2)", () => {
  it("claims nothing for the overflow when push is switched off after the pushes of their own", async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_APPROVAL_PUSHES_PER_PASS + 2; i++) ids.push(await waiting());
    await subscribe();
    const { ports: base, sent } = ports();
    // On for the pass's own check and the five pushes of their own, off when the overflow is
    // about to be claimed.
    let asked = 0;
    const p: NotifyPorts = {
      ...base,
      isOn: async () => ++asked <= 1 + MAX_APPROVAL_PUSHES_PER_PASS,
    };
    const counts = await notifyPass(p, candidateId);
    const left = await base.approvalsToNotify(candidateId);
    expect([counts.idle, sent.length, left.map((r) => r.requestId)]).toEqual([
      "switched_off",
      MAX_APPROVAL_PUSHES_PER_PASS,
      ids.slice(MAX_APPROVAL_PUSHES_PER_PASS),
    ]);
  });

  it("gives a request decided after it was read no push of its own and no slot", async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_APPROVAL_PUSHES_PER_PASS + 1; i++) ids.push(await waiting());
    await subscribe();
    const { ports: base, sent } = ports();
    // The first request is decided between the read and its claim.
    const p: NotifyPorts = {
      ...base,
      claimApproval: async (c, requestId) => {
        if (requestId === ids[0]) {
          await decideApprovals(db, { candidateId, requestIds: [requestId], decision: "approve" });
        }
        return base.claimApproval(c, requestId);
      },
    };
    await notifyPass(p, candidateId);
    expect(payloads(sent)).toEqual(
      ids.slice(1).map((id) => ({ v: 1, kind: "approval", id, request: "email_reply" })),
    );
  });

  it("leaves no overflow claim when claiming the overflow fails, so the next pass pushes them", async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_APPROVAL_PUSHES_PER_PASS + 2; i++) ids.push(await waiting());
    await subscribe();
    const { ports: base, sent } = ports();
    const failing: NotifyPorts = {
      ...base,
      claimApprovals: async () => {
        throw new Error("database went away");
      },
    };
    await expect(notifyPass(failing, candidateId)).rejects.toThrow("database went away");
    await notifyPass(base, candidateId);
    // The two left unclaimed are fewer than five: the next pass pushes each one alone.
    expect([payloads(sent).slice(MAX_APPROVAL_PUSHES_PER_PASS), await letters()]).toEqual([
      ids
        .slice(MAX_APPROVAL_PUSHES_PER_PASS)
        .map((id) => ({ v: 1, kind: "approval", id, request: "email_reply" })),
      [],
    ]);
  });
});

describe("notifyPass and the approval push window (#180 follow-up)", () => {
  it("pushes a request filed in the last day but never an older one", async () => {
    const old = await waiting();
    // A day and a second later by the Gate's clock: `old` is past the window, `fresh` is new.
    clock = new Date(clock.getTime() + APPROVAL_PUSH_WINDOW_HOURS * 3_600_000);
    const fresh = await waiting();
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    // Only `fresh`: `old` is exactly a day old, outside the window.
    expect([old !== fresh, payloads(sent)]).toEqual([
      true,
      [{ v: 1, kind: "approval", id: fresh, request: "email_reply" }],
    ]);
  });
});

// A drafted answer waiting for Paul: routine, so it waits for the day's quick-items push.
let answers = 0;
async function routineAnswer(): Promise<string> {
  clock = new Date(clock.getTime() + 1000);
  await setGateClock(db, clock);
  answers += 1;
  const filed = await fileAnswerDraft(db, {
    candidateId,
    answerId: randomUUID(),
    applicationId,
    fieldName: `question_${answers}`,
    canonicalId: "why-this-company",
    kind: "company_specific",
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("notifyPass and quick items (NS-353)", () => {
  it("pushes routine requests together in one quick-items push, never one by one", async () => {
    const reply = await waiting();
    await routineAnswer();
    await routineAnswer();
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    expect([payloads(sent), await pushEvents()]).toEqual([
      [
        { v: 1, kind: "approval", id: reply, request: "email_reply" },
        { v: 1, kind: "quick_items", count: 2 },
      ],
      [
        ["push.sent", `approval:${reply}`],
        ["push.sent", `candidate:${candidateId}`],
      ],
    ]);
  });

  it("pushes quick items at most once a day: later ones wait unclaimed for the next day", async () => {
    await routineAnswer();
    await subscribe();
    const { ports: p, sent } = ports();
    await notifyPass(p, candidateId);
    const later = await routineAnswer();
    await notifyPass(p, candidateId);
    expect([
      payloads(sent),
      (await p.approvalsToNotify(candidateId)).map((r) => r.requestId),
    ]).toEqual([[{ v: 1, kind: "quick_items", count: 1 }], [later]]);
  });

  it("pushes routine requests one by one when the routine read fails, rather than never", async () => {
    const answer = await routineAnswer();
    await subscribe();
    const { ports: base, sent } = ports();
    const p: NotifyPorts = {
      ...base,
      routine: async () => {
        throw new Error("db down");
      },
    };
    await notifyPass(p, candidateId);
    expect(payloads(sent)).toEqual([{ v: 1, kind: "approval", id: answer, request: "answer" }]);
  });
});

describe("pushApprovals' quick-items step (NS-353)", () => {
  it("logs the routine read's error class when it fails", async () => {
    await routineAnswer();
    await subscribe();
    const { ports: base } = ports();
    const logged: string[] = [];
    const p: NotifyPorts = {
      ...base,
      routine: async () => {
        throw new TypeError("db down");
      },
      onRoutineError: (errorClass) => logged.push(errorClass),
    };
    await notifyPass(p, candidateId);
    expect(logged).toEqual(["TypeError"]);
  });

  it("records the quick-items push with its own feed words", async () => {
    await routineAnswer();
    await subscribe();
    const { ports: p } = ports();
    await notifyPass(p, candidateId);
    const reasons = (await readEventsAfter(db, candidateId, 0n, 500))
      .map((e) => e.event)
      .filter((e) => e.type === "push.sent")
      .map((e) => e.reason);
    expect(reasons).toEqual(["Sent you a notification: quick items are waiting for your approval"]);
  });

  it("claims no quick item when push is switched off before the quick claims", async () => {
    const answer = await routineAnswer();
    await subscribe();
    const { ports: base } = ports();
    const outcome = await pushApprovals({ ...base, isOn: async () => false }, candidateId, () =>
      Promise.resolve(true),
    );
    expect([outcome, (await base.approvalsToNotify(candidateId)).map((r) => r.requestId)]).toEqual([
      "switched_off",
      [answer],
    ]);
  });

  it("claims at most MAX_WAITING_MORE quick items for one push", async () => {
    const ids = Array.from({ length: MAX_WAITING_MORE + 1 }, () => randomUUID());
    const claimed: string[][] = [];
    const { ports: base } = ports();
    await pushApprovals(
      {
        ...base,
        approvalsToNotify: async () => ids.map((requestId) => ({ requestId, kind: "answer" })),
        routine: async () => ids,
        quickItemsToday: async () => false,
        isOn: async () => true,
        claimApprovals: async (_candidate, requestIds) => {
          claimed.push(requestIds);
          return [];
        },
      },
      candidateId,
      () => Promise.resolve(true),
    );
    expect(claimed.map((c) => c.length)).toEqual([MAX_WAITING_MORE]);
  });
});
