import { companyDestination, selectedLinkedinId } from "./capture.js";
import type { JobDetails } from "./linkedin-posting.js";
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

// Fetch only the issued posting. Never follow a redirect, run page scripts,
// or open a browser surface, even when the static response lacks an action.
async function lookup(
  next: Issued,
  signal: AbortSignal,
  parse: (html: string) => Promise<unknown>,
): Promise<Lookup | "stop"> {
  if (signal.aborted) return "stop";
  const id = next.postingId;
  const url = `${LINKEDIN}/jobs/view/${id}/`;
  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
    redirect: "manual",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (response.redirected || (response.url && response.url !== url)) return "stop";
  if (response.status === 404 || response.status === 410) return { url: null };
  if (
    response.status !== 200 ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/html"
  )
    return "stop";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = 4 * 1024 * 1024;
  let html = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    remaining -= value.length;
    if (remaining < 0) {
      await reader.cancel();
      return "stop";
    }
    html += decoder.decode(value, { stream: true });
  }
  html += decoder.decode();
  if (!html.trim() || signal.aborted) return "stop";
  const result = (await parse(html)) as {
    canonical?: string;
    links?: unknown;
    details?: JobDetails;
  } | null;
  if (!result || !Array.isArray(result.links)) return "stop";
  if (result.canonical !== undefined) {
    const page = URL.parse(result.canonical, LINKEDIN);
    if (!page || page.origin !== LINKEDIN || selectedLinkedinId(page) !== id) return "stop";
  }
  const destination = companyDestination(result.links);
  // A prior import can already have a verified destination. Only reuse it
  // when the action is absent, never when present links disagree or fail validation.
  const reuse = next.hasCompanyLink && result.links.length === 0;
  return (destination || reuse) && result.details
    ? { url: destination, details: result.details }
    : { url: destination };
}

type Issued = { state: "next"; postingId: string; hasCompanyLink: boolean };
type Reply = { state: "wait" | "done" } | Issued;
type Lookup = { url: string | null; details?: JobDetails };
type Update = { result: { postingId: string } & Lookup } | { stop: true };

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
    return {
      state: "next",
      postingId: next.postingId,
      hasCompanyLink: next.hasCompanyLink === true,
    };
  return { state: "done" };
}

// Only an authenticated manual scan can issue work. Do not accept URLs or
// posting IDs from the page or read other LinkedIn tabs. No scheduled work.
let running = false;
export async function resolveLinks(
  port: chrome.runtime.Port,
  readSettings: () => Promise<ReturnType<typeof checkSettings>>,
) {
  if (running) return;
  running = true;
  const scanId = port.name;
  const controller = new AbortController();
  let pending: ((message: unknown) => void) | undefined;
  port.onMessage.addListener((message) => pending?.(message));
  port.onDisconnect.addListener(() => {
    controller.abort();
    pending?.(null);
  });
  function parse(html: string, next: Issued) {
    return new Promise<unknown>((resolve) => {
      const timeout = setTimeout(() => resolve(null), 5000);
      pending = (message) => {
        clearTimeout(timeout);
        resolve(message);
      };
      port.postMessage({ html, id: next.postingId, hasCompanyLink: next.hasCompanyLink });
    });
  }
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
      if (controller.signal.aborted) update = { stop: true };
      const next = await exchange(settings, scanId, update);
      if (next.state === "done" || (update && "stop" in update)) return;
      update = undefined;
      if (!controller.signal.aborted && next.state === "wait" && Date.now() < end) {
        await pause(2_000);
        continue;
      }
      if (next.state === "next" && !seen.has(next.postingId) && Date.now() < end) {
        const id = next.postingId;
        seen.add(id);
        if (nextRead > Date.now()) await pause(nextRead - Date.now());
        nextRead = Date.now() + 2_500;
        const posting = await lookup(next, controller.signal, (html) => parse(html, next)).catch(
          () => "stop" as const,
        );
        pending = undefined;
        if (posting !== "stop") {
          update = { result: { postingId: id, ...posting } };
          continue;
        }
      }
      await exchange(settings, scanId, { stop: true });
      return;
    }
  } finally {
    running = false;
  }
}
