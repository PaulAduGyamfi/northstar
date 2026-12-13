import { checkSettings, DEFAULT_API_ORIGIN } from "./settings.js";
import {
  isUdemyCourseUrl,
  type UdemySnapshot,
  udemyFingerprint,
  udemySyncRequest,
} from "./udemy.js";

// MV3 module service worker: receives Udemy progress snapshots from udemy-content.ts and posts
// them to the local Northstar server using the extension's saved key.

const lastSentByCourse = new Map<string, string>();

type UdemyMessage = {
  type?: unknown;
  snapshot?: unknown;
};

async function handleUdemyProgress(snapshot: UdemySnapshot): Promise<void> {
  const fp = udemyFingerprint(snapshot);
  if (lastSentByCourse.get(snapshot.courseSlug) === fp) return;

  const stored = await chrome.storage.local.get(["apiOrigin", "token"]);
  const checked = checkSettings({
    apiOrigin: String(stored.apiOrigin ?? DEFAULT_API_ORIGIN),
    token: String(stored.token ?? ""),
  });
  if (!checked.ok) return;

  const { url, init } = udemySyncRequest(checked.settings, snapshot);
  try {
    const res = await fetch(url, init);
    if (res.ok) lastSentByCourse.set(snapshot.courseSlug, fp);
  } catch {
    // Local server not running; next progress update will retry.
  }
}

chrome.runtime.onMessage.addListener((raw, sender) => {
  const msg = raw as UdemyMessage | null;
  if (msg?.type !== "udemy_progress") return undefined;
  if (!isUdemyCourseUrl(sender.tab?.url)) return undefined;
  const snapshot = msg.snapshot as UdemySnapshot | undefined;
  if (!snapshot || typeof snapshot.courseSlug !== "string") return undefined;
  void handleUdemyProgress(snapshot);
  return undefined;
});
