import { companyDestination, selectedLinkedinId } from "./capture.js";
import type { checkSettings, Settings } from "./settings.js";

const LINKEDIN = "https://www.linkedin.com";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function canStartCheck(
  sender: chrome.runtime.MessageSender,
  scanId: unknown,
): scanId is string {
  // After client-side navigation, sender.url still names the first page.
  // Authenticate that document's origin and check the current tab's route.
  const initial = sender.url && URL.parse(sender.url);
  const page = sender.tab?.url ? URL.parse(sender.tab.url) : initial;
  return (
    !!initial &&
    !initial.username &&
    !initial.password &&
    !!page &&
    page.origin === initial.origin &&
    sender.id === chrome.runtime.id &&
    sender.frameId === 0 &&
    sender.tab?.id !== undefined &&
    !page.username &&
    !page.password &&
    /^http:\/\/(?:northstar\.localhost|localhost|127\.0\.0\.1):3100$/.test(page.origin) &&
    (page.pathname === "/" || page.pathname === "/jobs") &&
    (!sender.origin || sender.origin === page.origin) &&
    typeof scanId === "string" &&
    UUID.test(scanId)
  );
}

// Chrome serializes this function. No outside references, no clicks, no form
// values, no page text. Recheck the location inside the exact document read.
export function readCompanyAction(expected: string, readLinks = true) {
  if (location.href !== expected || location.origin !== "https://www.linkedin.com") return "stop";
  const nav = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  const expired = nav?.responseStatus === 404 || nav?.responseStatus === 410;
  if (!expired && nav && nav.responseStatus >= 400) return "stop";
  const visible = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const blocked = document.querySelectorAll(
    'input[type="password"], iframe[src*="captcha" i], form[action*="/checkpoint/"], .authwall',
  );
  if (Array.from(blocked).some(visible)) return "stop";
  if (expired || !readLinks) return "missing";
  const links = document.querySelectorAll<HTMLAnchorElement>(
    'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
  );
  if (links.length > 10) return "missing";
  const hrefs: string[] = [];
  for (const link of Array.from(links)) {
    if (!visible(link)) continue;
    if (link.href.length > 8192) return "missing";
    hrefs.push(link.href);
  }
  return hrefs;
}

function jobPage(raw: string, id: string) {
  const page = URL.parse(raw);
  if (!page || page.origin !== LINKEDIN || page.username || page.password) return "stop";
  // LinkedIn can redirect an expired posting to a generic Jobs page or
  // another opening. Do not read Apply links on either destination.
  const jobs = /^\/jobs(?:\/(?:search|collections(?:\/[\w-]+)?))?\/?$/.test(page.pathname);
  const posting = /^\/jobs\/view\/(?:[^/]+-)?[1-9]\d{0,19}\/?$/.test(page.pathname);
  if (!jobs && !posting) return "stop";
  const selected = selectedLinkedinId(page);
  if (selected === id) return "selected";
  if (!selected && (posting || page.searchParams.has("currentJobId"))) return "stop";
  return "redirected";
}

// One extension-created, inactive tab for this click only. If the user opens
// it, relinquish it permanently, even if they immediately switch back.
class LookupTab {
  private tabId?: number;
  private lastUrl?: string;
  private claimed = false;
  private activated = ({ tabId }: { tabId: number }) => {
    if (tabId === this.tabId) this.claimed = true;
  };

  async read(id: string): Promise<string | null | "stop"> {
    const url = `${LINKEDIN}/jobs/view/${id}/`;
    if (this.tabId === undefined) {
      const tab = await chrome.tabs.create({ active: false, url });
      if (tab.id === undefined || tab.active) return "stop";
      this.tabId = tab.id;
      chrome.tabs.onActivated.addListener(this.activated);
    } else {
      const tab = await chrome.tabs.get(this.tabId);
      if (this.claimed || tab.active || tab.pendingUrl || !tab.url || tab.url !== this.lastUrl)
        return "stop";
      await chrome.tabs.update(this.tabId, { url });
    }
    const deadline = Date.now() + 15_000;
    let loaded: number | undefined;
    while (Date.now() < deadline) {
      await pause(500);
      const tab = await chrome.tabs.get(this.tabId);
      if (this.claimed || tab.active) return "stop";
      if (tab.pendingUrl || tab.status === "loading") continue;
      // This also stops the batch on account, sign-in and challenge redirects.
      if (!tab.url) return "stop";
      const page = jobPage(tab.url, id);
      if (page === "stop") return "stop";
      this.lastUrl = tab.url;
      loaded ??= Date.now();
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: this.tabId, frameIds: [0] },
        func: readCompanyAction,
        args: [tab.url, page === "selected"],
      });
      const result = frame?.result;
      if (this.claimed || !result || result === "stop") return "stop";
      if (page === "redirected" || result === "missing") return null;
      if (result.length) return companyDestination(result);
      // Give the client-rendered action time to appear. Easy Apply can have
      // no external destination at all.
      if (Date.now() - loaded >= 5_000) return null;
    }
    return "stop";
  }

  async close() {
    try {
      if (this.tabId === undefined) return;
      const tab = await chrome.tabs.get(this.tabId);
      const url = tab.pendingUrl ?? tab.url;
      if (this.claimed || tab.active || !url || URL.parse(url)?.origin !== LINKEDIN) return;
      await chrome.tabs.remove(this.tabId);
    } catch {
      // The user may have closed the tab.
    } finally {
      chrome.tabs.onActivated.removeListener(this.activated);
    }
  }
}

type Reply = { state: "wait" | "done" } | { state: "next"; postingId: string };
type Update = { result: { postingId: string; url: string | null } } | { stop: true };

async function exchange(settings: Settings, scanId: string, update?: Update): Promise<Reply> {
  const response = await fetch(`${settings.apiOrigin}/jobs/linkedin/resolve`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${settings.token}`,
      "content-type": "application/json",
    },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ scanId, ...update }),
  });
  if (!response.ok) return { state: "done" };
  const next = (await response.json()) as Partial<Reply> | null;
  if (next?.state === "wait") return { state: "wait" };
  if (
    next?.state === "next" &&
    typeof next.postingId === "string" &&
    /^[1-9]\d{0,19}$/.test(next.postingId)
  )
    return { state: "next", postingId: next.postingId };
  return { state: "done" };
}

// Only an authenticated manual scan can issue work. Do not accept URLs or
// posting IDs from the page or read other LinkedIn tabs. No scheduled work.
let running = false;
export async function resolveLinks(
  scanId: string,
  readSettings: () => Promise<ReturnType<typeof checkSettings>>,
) {
  if (running) return;
  running = true;
  const tab = new LookupTab();
  const seen = new Set<string>();
  const end = Date.now() + 2 * 60 * 60_000;
  let nextRead = 0;
  let update: Update | undefined;
  let initial: Settings | undefined;
  try {
    while (true) {
      const checked = await readSettings();
      if (!checked.ok) return;
      const settings = checked.settings;
      initial ??= settings;
      if (initial.token !== settings.token || initial.apiOrigin !== settings.apiOrigin) return;
      const next = await exchange(settings, scanId, update);
      if (next.state === "done") return;
      update = undefined;
      if (next.state === "wait" && Date.now() < end) {
        await pause(2_000);
        continue;
      }
      if (next.state === "next" && !seen.has(next.postingId) && Date.now() < end) {
        const id = next.postingId;
        seen.add(id);
        if (nextRead > Date.now()) await pause(nextRead - Date.now());
        nextRead = Date.now() + 2_500;
        const url = await tab.read(id).catch(() => "stop" as const);
        if (url !== "stop") {
          update = { result: { postingId: id, url } };
          continue;
        }
      }
      await exchange(settings, scanId, { stop: true });
      return;
    }
  } finally {
    await tab.close();
    running = false;
  }
}
