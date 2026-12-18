import {
  type AiProjectFrame,
  aiProjectFingerprint,
  isAutoSyncAiProjectUrl,
  mergeAiProjectFrames,
  saveProjectSnapshot,
} from "./ai-project.js";
import { extensionKeys, moveOldKey, readSettings } from "./key-store.js";
import {
  isUdemyCourseUrl,
  type UdemySnapshot,
  udemyFingerprint,
  udemySyncRequest,
} from "./udemy.js";

// MV3 module service worker: receives progress snapshots from Udemy and Claude Artifact content
// scripts and posts them to the local Northstar server using the extension's saved key.

const lastSentByCourse = new Map<string, string>();
const lastSentByProject = new Map<string, string>();
const framesByTab = new Map<
  number,
  { url: string; top?: AiProjectFrame; inner?: AiProjectFrame }
>();

type BackgroundMessage = {
  type?: unknown;
  snapshot?: unknown;
  frame?: unknown;
};

// The key comes from the extension's own store (NS-532), never chrome.storage.local.
const readSavedSettings = () => readSettings(chrome.storage.local, extensionKeys());

// Move a key an older version left in chrome.storage.local as soon as the extension updates or
// the browser starts, not only on the first use, so it never sits where content scripts read.
const moveNow = () => {
  void moveOldKey(chrome.storage.local, extensionKeys()).catch(() => {
    // Left in place; the next start or the next use tries again.
  });
};
chrome.runtime.onInstalled.addListener(moveNow);
chrome.runtime.onStartup.addListener(moveNow);

async function handleUdemyProgress(snapshot: UdemySnapshot): Promise<void> {
  const fp = udemyFingerprint(snapshot);
  if (lastSentByCourse.get(snapshot.courseSlug) === fp) return;
  const checked = await readSavedSettings();
  if (!checked.ok) return;
  const { url, init } = udemySyncRequest(checked.settings, snapshot);
  try {
    const res = await fetch(url, init);
    if (res.ok) lastSentByCourse.set(snapshot.courseSlug, fp);
  } catch {
    // Local server not running; next progress update will retry.
  }
}

async function handleAiProjectFrame(
  tabId: number,
  tabUrl: string,
  frame: AiProjectFrame,
): Promise<boolean | undefined> {
  const prev = framesByTab.get(tabId);
  const entry = prev && prev.url === tabUrl ? prev : { url: tabUrl };
  if (frame.isTop) {
    entry.top = frame;
  } else {
    entry.inner = frame;
  }
  framesByTab.set(tabId, entry);

  const merged = mergeAiProjectFrames(tabUrl, [entry.top, entry.inner]);
  if (!merged) return;
  const fp = aiProjectFingerprint(merged);
  if (lastSentByProject.get(merged.projectUrl) === fp) return;

  const checked = await readSavedSettings();
  if (!checked.ok) return;
  const { status, body } = await saveProjectSnapshot(checked.settings, merged);
  if (status === 200 && body?.synced === true) lastSentByProject.set(merged.projectUrl, fp);
  // Signal transient failures so an unchanged tab can send the next polling
  // snapshot. A removal or a rejected key must never trigger repeated writes.
  return status === 0 || status === 503;
}

chrome.runtime.onMessage.addListener((raw, sender, reply) => {
  const msg = raw as BackgroundMessage | null;
  if (msg?.type === "udemy_progress") {
    if (!isUdemyCourseUrl(sender.tab?.url)) return undefined;
    const snapshot = msg.snapshot as UdemySnapshot | undefined;
    if (!snapshot || typeof snapshot.courseSlug !== "string") return undefined;
    void handleUdemyProgress(snapshot);
    return undefined;
  }
  if (msg?.type === "ai_project_frame") {
    const tabId = sender.tab?.id;
    const tabUrl = sender.tab?.url;
    if (tabId === undefined || !tabUrl || !isAutoSyncAiProjectUrl(tabUrl)) return undefined;
    const frame = msg.frame as AiProjectFrame | undefined;
    if (!frame || typeof frame.isTop !== "boolean") return undefined;
    void handleAiProjectFrame(tabId, tabUrl, frame).then(
      (retry) => reply({ retry: retry === true }),
      () => reply({ retry: false }),
    );
    return true;
  }
  return undefined;
});
