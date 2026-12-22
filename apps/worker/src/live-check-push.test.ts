import type { EventClaimResult, LivePushSubscription } from "@northstar/db";
import { CandidateId, type PushPayload } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { type LiveCheckPushPorts, pushLiveCheck } from "./live-check-push.js";

// The live check's push (NS-602 item 1) on fakes: claimed before any send, once per submission,
// nothing while push is off or no browser listens, and a failure never thrown into the check.

const CANDIDATE = CandidateId.parse("6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f");
const APP = "2c8e7a10-3f4b-4d5c-8e6f-7a8b9c0d1e2f";
const sub = (id: string) =>
  ({
    id,
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  }) as unknown as LivePushSubscription;

type Calls = { order: string[]; payloads: PushPayload[]; records: unknown[] };

function fakes(over: Partial<LiveCheckPushPorts> = {}): {
  ports: LiveCheckPushPorts;
  calls: Calls;
} {
  const calls: Calls = { order: [], payloads: [], records: [] };
  let claimed = false;
  const ports: LiveCheckPushPorts = {
    isOn: async () => true,
    live: async () => [sub("a"), sub("b")],
    claim: async (): Promise<EventClaimResult> => {
      calls.order.push("claim");
      if (claimed) return { kind: "already_claimed" };
      claimed = true;
      return { kind: "claimed", notificationId: "n-1" };
    },
    send: async (_c, subscription, payload) => {
      calls.order.push(`send:${subscription.id}`);
      calls.payloads.push(payload);
      return "sent";
    },
    removeGone: async () => {},
    record: async (_c, input) => {
      calls.order.push("record");
      calls.records.push(input);
    },
    ...over,
  };
  return { ports, calls };
}

describe("pushLiveCheck (NS-602 item 1)", () => {
  it("claims, then pushes the application's id and the check's kind to every browser, then records once", async () => {
    const { ports, calls } = fakes();
    expect(await pushLiveCheck(ports, CANDIDATE, APP, "captcha")).toBe("sent");
    expect(calls).toEqual({
      order: ["claim", "send:a", "send:b", "record"],
      payloads: [
        { v: 1, kind: "live_check", id: APP, check: "captcha" },
        { v: 1, kind: "live_check", id: APP, check: "captcha" },
      ],
      records: [
        { notificationId: "n-1", liveCheckApplicationId: APP, sent: 2, gone: 0, rejected: 0 },
      ],
    });
  });

  it("pushes once for a submission however often its check is offered", async () => {
    const { ports, calls } = fakes();
    const outcomes = [
      await pushLiveCheck(ports, CANDIDATE, APP, "captcha"),
      await pushLiveCheck(ports, CANDIDATE, APP, "email_code"),
    ];
    expect([outcomes, calls.payloads.length]).toEqual([["sent", "already_claimed"], 2]);
  });

  it("claims nothing while push is paused or no browser listens", async () => {
    const off = fakes({ isOn: async () => false });
    const none = fakes({ live: async () => [] });
    expect([
      await pushLiveCheck(off.ports, CANDIDATE, APP, "captcha"),
      await pushLiveCheck(none.ports, CANDIDATE, APP, "captcha"),
      off.calls.order,
      none.calls.order,
    ]).toEqual(["off", "no_browsers", [], []]);
  });

  it("sends nothing when there is no submission in progress to claim for", async () => {
    const { ports, calls } = fakes({ claim: async () => ({ kind: "not_found" }) });
    expect([await pushLiveCheck(ports, CANDIDATE, APP, "captcha"), calls.order]).toEqual([
      "not_found",
      [],
    ]);
  });

  it("records a push no browser took, and keeps the claim", async () => {
    const { ports, calls } = fakes({
      send: async () => {
        throw new Error("held back");
      },
    });
    expect(await pushLiveCheck(ports, CANDIDATE, APP, "email_code")).toBe("undelivered");
    expect(calls.records).toEqual([
      { notificationId: "n-1", liveCheckApplicationId: APP, sent: 0, gone: 0, rejected: 0 },
    ]);
  });

  it("answers failed, never throws, when a read or the record fails", async () => {
    const broken = fakes({
      isOn: async () => {
        throw new Error("connection refused for northstar_app");
      },
    });
    const unrecorded = fakes({
      record: async () => {
        throw new Error("synthetic");
      },
    });
    expect([
      await pushLiveCheck(broken.ports, CANDIDATE, APP, "captcha"),
      await pushLiveCheck(unrecorded.ports, CANDIDATE, APP, "captcha"),
    ]).toEqual(["failed", "failed"]);
  });
});
