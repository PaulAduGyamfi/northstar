import { describe, expect, it } from "vitest";
import {
  disablePush,
  enablePush,
  type PushBrowser,
  pushControl,
  pushedHere,
  vapidKeyBytes,
} from "./push";

// "Turn on notifications" (NS-193 slice 2) with the browser and API faked. Synthetic keys only.

const PUBLIC_KEY = `B${"A".repeat(86)}`;
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-1";

type Call = { url: string; body?: unknown };

function fakeFetch(answers: Record<string, { status: number; body: unknown }>, calls: Call[]) {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const a = answers[url] ?? { status: 404, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
}

function fakeSubscription(log: string[]) {
  return {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: async () => {
      log.push("unsubscribe");
      return true;
    },
  } as unknown as PushSubscription;
}

function fakeBrowser(
  log: string[],
  over: { permission?: NotificationPermission; existing?: boolean } = {},
): Omit<PushBrowser, "fetch"> {
  const sub = fakeSubscription(log);
  const registration = {
    pushManager: {
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        log.push(`subscribe:${options.userVisibleOnly}`);
        return sub;
      },
      getSubscription: async () => (over.existing === false ? null : sub),
    },
  } as unknown as ServiceWorkerRegistration;
  return {
    serviceWorker: {
      register: async (path: string | URL) => {
        log.push(`register:${String(path)}`);
        return registration;
      },
      getRegistration: async () => registration,
    } as unknown as PushBrowser["serviceWorker"],
    requestPermission: async () => over.permission ?? "granted",
  };
}

const keyAnswer = (publicKey: string | null) => ({
  "/api/push/key": { status: 200, body: { publicKey, subscriptions: 0 } },
});

describe("enablePush (NS-193 slice 2)", () => {
  it("registers the service worker, subscribes with the VAPID key and stores the subscription", async () => {
    const log: string[] = [];
    const calls: Call[] = [];
    const fetch = fakeFetch(
      { ...keyAnswer(PUBLIC_KEY), "/api/push/subscribe": { status: 200, body: { created: true } } },
      calls,
    );
    const outcome = await enablePush({ ...fakeBrowser(log), fetch });
    expect(outcome).toEqual({ ok: true, message: "Notifications are on in this browser." });
    expect(log).toEqual(["register:/sw.js", "subscribe:true"]);
    expect(calls[1]).toEqual({
      url: "/api/push/subscribe",
      body: { endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } },
    });
  });

  it("says push isn't set up and asks nothing of the browser when there is no key", async () => {
    const log: string[] = [];
    const outcome = await enablePush({
      ...fakeBrowser(log),
      fetch: fakeFetch(keyAnswer(null), []),
    });
    expect([outcome.ok, log]).toEqual([false, []]);
  });

  it("stops when Paul blocks notifications", async () => {
    const log: string[] = [];
    const outcome = await enablePush({
      ...fakeBrowser(log, { permission: "denied" }),
      fetch: fakeFetch(keyAnswer(PUBLIC_KEY), []),
    });
    expect(outcome).toEqual({
      ok: false,
      message: "Notifications are blocked for Northstar in this browser's settings.",
    });
    expect(log).toEqual([]);
  });

  it("drops the browser's subscription again when the API won't store it", async () => {
    const log: string[] = [];
    const fetch = fakeFetch(
      {
        ...keyAnswer(PUBLIC_KEY),
        "/api/push/subscribe": { status: 400, body: { error: "endpoint_not_allowed" } },
      },
      [],
    );
    const outcome = await enablePush({ ...fakeBrowser(log), fetch });
    expect(outcome).toEqual({
      ok: false,
      message: "This browser's push service isn't one Northstar sends to.",
    });
    expect(log).toEqual(["register:/sw.js", "subscribe:true", "unsubscribe"]);
  });
});

describe("disablePush (NS-193 slice 2)", () => {
  it("has the API forget the subscription, then drops it in the browser", async () => {
    const log: string[] = [];
    const calls: Call[] = [];
    const fetch = fakeFetch(
      { "/api/push/unsubscribe": { status: 200, body: { removed: true } } },
      calls,
    );
    const outcome = await disablePush({ ...fakeBrowser(log), fetch });
    expect([outcome.ok, calls, log]).toEqual([
      true,
      [{ url: "/api/push/unsubscribe", body: { endpoint: ENDPOINT } }],
      ["unsubscribe"],
    ]);
  });

  it("keeps the browser's subscription when the API couldn't forget it", async () => {
    const log: string[] = [];
    const fetch = fakeFetch({ "/api/push/unsubscribe": { status: 503, body: {} } }, []);
    const outcome = await disablePush({ ...fakeBrowser(log), fetch });
    expect([outcome.ok, log]).toEqual([false, []]);
  });
});

describe("pushControl (NS-296)", () => {
  const key = { publicKey: PUBLIC_KEY, subscriptions: 1 };

  it("offers one button that turns notifications off when this browser has them on", () => {
    expect(pushControl(key, true)).toEqual({
      line: "Notifications are on in this browser.",
      button: { label: "Turn off notifications in this browser", action: "disable" },
    });
  });

  it("offers one button that turns them on when this browser has them off", () => {
    expect(pushControl(key, false)).toEqual({
      line: "Notifications are off in this browser.",
      button: { label: "Turn on notifications", action: "enable" },
    });
  });

  it("reads as off when this browser holds a subscription Northstar no longer has", () => {
    expect(pushControl({ publicKey: PUBLIC_KEY, subscriptions: 0 }, true)).toEqual({
      line: "Notifications are off in this browser.",
      button: { label: "Turn on notifications", action: "enable" },
    });
  });

  it("says it couldn't check this browser, never off, and still offers to turn them on", () => {
    expect(pushControl(key, null)).toEqual({
      line: "Couldn't check this browser's notifications.",
      button: { label: "Turn on notifications", action: "enable" },
    });
  });

  it("offers no button when notifications aren't set up on this computer, and says where to read how", () => {
    expect(pushControl({ publicKey: null, subscriptions: 0 }, false)).toEqual({
      line: 'Notifications aren\'t set up on this computer yet. "Turn on notifications" in the setup guide shows how.',
      button: null,
    });
  });

  it("still offers to turn them on when the check couldn't be read", () => {
    expect(pushControl(null, false)).toEqual({
      line: "Couldn't check notifications.",
      button: { label: "Turn on notifications", action: "enable" },
    });
  });
});

describe("pushedHere (NS-296)", () => {
  it("is true when this browser holds a subscription and false when it doesn't", async () => {
    expect([
      await pushedHere(fakeBrowser([])),
      await pushedHere(fakeBrowser([], { existing: false })),
    ]).toEqual([true, false]);
  });

  it("is false with no service worker registered, and null when the browser call fails", async () => {
    const none = { ...fakeBrowser([]), serviceWorker: { getRegistration: async () => undefined } };
    const broken = {
      ...fakeBrowser([]),
      serviceWorker: {
        getRegistration: async () => {
          throw new Error("blocked");
        },
      },
    };
    expect([
      await pushedHere(none as unknown as PushBrowser),
      await pushedHere(broken as unknown as PushBrowser),
    ]).toEqual([false, null]);
  });
});

describe("vapidKeyBytes", () => {
  it("decodes the base64url key into its 65 bytes", () => {
    const bytes = vapidKeyBytes(PUBLIC_KEY);
    expect([bytes.length, bytes[0]]).toEqual([65, 4]);
  });
});
