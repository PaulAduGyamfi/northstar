import { z } from "zod";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "./client-fetch";
import { inGuide } from "./setup-guide";

// "Turn on notifications" on Today (NS-193 slice 2, ADR-0032): registers the service worker
// (public/sw.js), asks the browser's permission, subscribes with the API's VAPID public key and
// stores the subscription through the API (session only). The browser pieces are passed in, so
// tests need no browser. A push only shows fixed words and opens Today; it never acts.

export type PushBrowser = {
  // navigator.serviceWorker, or null where the browser has none.
  serviceWorker: Pick<ServiceWorkerContainer, "register" | "getRegistration"> | null;
  // Notification.requestPermission, or null where the browser has no notifications.
  requestPermission: (() => Promise<NotificationPermission>) | null;
  fetch?: typeof fetch;
};

export type PushOutcome = { ok: true; message: string } | { ok: false; message: string };

export const SW_PATH = "/sw.js";

export const KeyBody = z.object({
  publicKey: z.string().nullable(),
  subscriptions: z.number().nullable(),
});
export type PushKey = z.infer<typeof KeyBody>;

// The VAPID key as the bytes pushManager.subscribe wants.
export function vapidKeyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const base64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const supported = (b: PushBrowser): boolean =>
  b.serviceWorker !== null && b.requestPermission !== null;

// What Today says about notifications, from GET /push/key.
// Notifications need keys only Paul can add; the guide's "Turn on notifications" says how.
export const PUSH_NOT_SET_UP = `Notifications aren't set up on this computer yet. ${inGuide("notifications")} shows how.`;

// One control on Today (NS-296): a line saying whether notifications are on in this browser, and
// the one button that changes it. `here` is whether this browser holds a subscription (null when
// it can't tell). No button when notifications can't work on this computer yet.
export type PushControl = {
  line: string;
  button: { label: string; action: "enable" | "disable" } | null;
};

const TURN_ON = { label: "Turn on notifications", action: "enable" as const };

export function pushControl(key: PushKey | null, here: boolean | null): PushControl {
  if (key === null) return { line: "Couldn't check notifications.", button: TURN_ON };
  if (key.publicKey === null) return { line: PUSH_NOT_SET_UP, button: null };
  // This browser holds a subscription Northstar no longer has (a push service said it was gone):
  // it's off, as the setup checklist says, and turning it on stores it again.
  if (here === true && key.subscriptions !== 0) {
    return {
      line: "Notifications are on in this browser.",
      button: { label: "Turn off notifications in this browser", action: "disable" },
    };
  }
  if (here === null)
    return { line: "Couldn't check this browser's notifications.", button: TURN_ON };
  return { line: "Notifications are off in this browser.", button: TURN_ON };
}

// Whether this browser holds a notifications subscription, or null when it can't tell.
export async function pushedHere(b: PushBrowser): Promise<boolean | null> {
  try {
    const registration = await b.serviceWorker?.getRegistration(SW_PATH);
    if (!registration) return false;
    return (await registration.pushManager.getSubscription()) !== null;
  } catch {
    return null;
  }
}

export async function readPushKey(fetchFn: typeof fetch = fetch): Promise<PushKey | null> {
  try {
    const res = await apiFetch("/api/push/key", {}, fetchFn);
    if (!res.ok) return null;
    const parsed = KeyBody.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const ERRORS: Record<string, string> = {
  push_not_set_up: PUSH_NOT_SET_UP,
  endpoint_not_allowed: "This browser's push service isn't one Northstar sends to.",
};

async function post(
  path: string,
  body: unknown,
  fetchFn: typeof fetch,
): Promise<PushOutcome | null> {
  try {
    const res = await apiFetch(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      fetchFn,
    );
    if (res.ok) return null;
    const error = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, message: ERRORS[error.error ?? ""] ?? "Couldn't save that. Try again." };
  } catch (error) {
    return {
      ok: false,
      message: isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar.",
    };
  }
}

// Turns notifications on in this browser.
export async function enablePush(b: PushBrowser): Promise<PushOutcome> {
  const fetchFn = b.fetch ?? fetch;
  if (b.serviceWorker === null || b.requestPermission === null) {
    return { ok: false, message: "This browser can't show notifications." };
  }
  const key = await readPushKey(fetchFn);
  if (key === null) return { ok: false, message: "Couldn't reach Northstar." };
  if (key.publicKey === null) return { ok: false, message: ERRORS.push_not_set_up as string };
  const permission = await b.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      message: "Notifications are blocked for Northstar in this browser's settings.",
    };
  }
  let subscription: PushSubscription;
  try {
    const registration = await b.serviceWorker.register(SW_PATH, { scope: "/" });
    subscription = await registration.pushManager.subscribe({
      // Every push shows a notification (the service worker's fixed words).
      userVisibleOnly: true,
      applicationServerKey: vapidKeyBytes(key.publicKey),
    });
  } catch {
    return { ok: false, message: "This browser couldn't subscribe. Try again." };
  }
  const json = subscription.toJSON();
  const failed = await post(
    "/api/push/subscribe",
    { endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } },
    fetchFn,
  );
  if (failed) {
    // Not stored, so not kept: nothing would ever push to it.
    await subscription.unsubscribe().catch(() => false);
    return failed;
  }
  return { ok: true, message: "Notifications are on in this browser." };
}

// Turns notifications off in this browser: the API forgets the subscription first, then the
// browser drops it.
export async function disablePush(b: PushBrowser): Promise<PushOutcome> {
  const fetchFn = b.fetch ?? fetch;
  const registration = await b.serviceWorker?.getRegistration(SW_PATH).catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription().catch(() => null);
  if (!subscription) return { ok: true, message: "Notifications are already off in this browser." };
  const failed = await post("/api/push/unsubscribe", { endpoint: subscription.endpoint }, fetchFn);
  if (failed) return failed;
  await subscription.unsubscribe().catch(() => false);
  return { ok: true, message: "Notifications are off in this browser." };
}
