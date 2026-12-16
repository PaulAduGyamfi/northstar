import {
  type AiProjectFrame,
  aiProjectFingerprint,
  isAutoSyncAiProjectUrl,
  mergeAiProjectFrames,
  saveProjectSnapshot,
} from "./ai-project.js";
import { canStartCheck, resolveLinks } from "./linkedin.js";
import { checkSettings, DEFAULT_API_ORIGIN } from "./settings.js";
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

async function readSavedSettings() {
  const stored = await chrome.storage.local.get(["apiOrigin", "token"]);
  return checkSettings({
    apiOrigin: String(stored.apiOrigin ?? DEFAULT_API_ORIGIN),
    token: String(stored.token ?? ""),
  });
}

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

chrome.runtime.onConnect.addListener((port) => {
  if (!port.sender || !canStartCheck(port.sender, port.name)) return port.disconnect();
  void resolveLinks(port, readSavedSettings)
    .catch(() => {})
    .finally(() => port.disconnect());
});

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
