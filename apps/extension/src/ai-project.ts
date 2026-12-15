import type { Settings } from "./settings.js";

// Pure AI artifact & project sync helpers for the Chrome extension (Claude Artifacts, ChatGPT,
// Gemini, v0, Bolt, Lovable, Replit, GitHub, or any HTTPS project page).
// Zero @northstar/* imports so dist/*.js runs directly in Chrome without a bundler.

export type AiProjectFrame = {
  isTop: boolean;
  title: string | null;
  completedItems: number | null;
  totalItems: number | null;
  percent: number | null;
};

export type AiProjectSyncPayload = {
  projectUrl: string;
  title: string | null;
  completedItems: number | null;
  totalItems: number | null;
  percent: number | null;
};

export const AI_PROJECT_SYNC_TIMEOUT_MS = 15_000;

const GENERIC_TITLES = new Set([
  "claude",
  "claude artifact",
  "artifact",
  "chatgpt",
  "gemini",
  "google gemini",
  "v0",
  "bolt",
  "lovable",
  "replit",
  "github",
]);

export function cleanProjectUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (!parsed.hostname.includes(".")) return null;
    if (parsed.hash.toLowerCase() === "#no_universal_links") {
      parsed.hash = "";
    }
    const str = parsed.toString();
    return str.length <= 500 ? str : null;
  } catch {
    return null;
  }
}

export function isAutoSyncAiProjectUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "claude.ai" && parsed.pathname.startsWith("/artifact/")) return true;
    if (host === "claude.site" || host.endsWith(".claude.site")) return true;
    return false;
  } catch {
    return false;
  }
}

export function cleanProjectTitle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s*[|\-–·]\s*(Claude|ChatGPT|Gemini|v0|Bolt|Lovable|Replit|GitHub)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .toWellFormed()
    .trim();
  if (cleaned.length < 2) return null;
  if (GENERIC_TITLES.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

export function parseItemProgressText(text: string): {
  completedItems: number | null;
  totalItems: number | null;
  percent: number | null;
} {
  const pairMatch =
    /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\s*(?:done|completed?|finished|checked|items?|tasks?|steps?|lessons?|modules?)?\b/i.exec(
      text,
    );
  if (pairMatch) {
    const completed = Number(pairMatch[1]);
    const total = Number(pairMatch[2]);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed <= total) {
      return {
        completedItems: completed,
        totalItems: total,
        percent: Math.round((completed / total) * 100),
      };
    }
  }
  const pctMatch = /\b(\d{1,3})\s*%\s*(?:done|complete|completed|progress)?\b/i.exec(text);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
      return { completedItems: null, totalItems: null, percent: pct };
    }
  }
  return { completedItems: null, totalItems: null, percent: null };
}

// Combines top-frame canonical URL + title with any inner artifact iframe's title & progress.
export function mergeAiProjectFrames(
  tabUrl: string | undefined,
  frames: readonly (AiProjectFrame | null | undefined)[],
): AiProjectSyncPayload | null {
  const projectUrl = cleanProjectUrl(tabUrl);
  if (!projectUrl) return null;

  const valid = frames.filter((f): f is AiProjectFrame => Boolean(f));
  const inner = valid.filter((f) => !f.isTop);
  const top = valid.filter((f) => f.isTop);

  // Prefer a real heading/title from the inner artifact frame first, then the top shell frame.
  let title: string | null = null;
  for (const frame of [...inner, ...top]) {
    const candidate = cleanProjectTitle(frame.title);
    if (candidate) {
      title = candidate;
      break;
    }
  }

  if (new URL(projectUrl).hostname === "github.com")
    return { projectUrl, title, completedItems: null, totalItems: null, percent: null };

  // Prefer the richest progress signal: exact item counts first (inner before top), then explicit %.
  let completedItems: number | null = null;
  let totalItems: number | null = null;
  let percent: number | null = null;

  for (const frame of [...inner, ...top]) {
    if (
      frame.totalItems !== null &&
      frame.totalItems > 0 &&
      frame.totalItems <= 10000 &&
      Number.isInteger(frame.totalItems) &&
      frame.completedItems !== null &&
      Number.isInteger(frame.completedItems)
    ) {
      if (totalItems === null || frame.totalItems > totalItems) {
        totalItems = frame.totalItems;
        completedItems = Math.min(frame.totalItems, Math.max(0, frame.completedItems));
        percent = Math.round((completedItems / totalItems) * 100);
      }
    }
  }

  if (percent === null) {
    for (const frame of [...inner, ...top]) {
      if (frame.percent !== null && frame.percent >= 0 && frame.percent <= 100) {
        percent = Math.round(frame.percent);
        break;
      }
    }
  }

  return { projectUrl, title, completedItems, totalItems, percent };
}

export function aiProjectFingerprint(data: AiProjectSyncPayload): string {
  return `${data.projectUrl}|${data.title ?? ""}|${data.completedItems ?? "n"}/${data.totalItems ?? "n"}|${data.percent ?? "n"}`;
}

export function aiProjectSyncRequest(
  settings: Settings,
  data: AiProjectSyncPayload,
): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/growth/project-sync`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(AI_PROJECT_SYNC_TIMEOUT_MS),
    },
  };
}

// Carry only a Claude artifact id in the fragment. Grow still requires
// a signed-in user to press Track project before a removal can be undone.
export function projectRecoveryLink(projectUrl: string): string {
  const id = /^https:\/\/claude\.ai\/artifact\/([a-zA-Z0-9_-]{1,160})\/?$/.exec(projectUrl)?.[1];
  return `http://northstar.localhost:3100/grow#${id ? `track-claude=${id}` : "ai-projects"}`;
}

export async function saveProjectSnapshot(
  settings: Settings,
  data: AiProjectSyncPayload,
  send: typeof fetch = fetch,
) {
  // A 503 from this endpoint means the write failed. Don't replay a
  // timeout or a lost response, since it may already have committed.
  for (let attempt = 0; ; attempt++) {
    const { url, init } = aiProjectSyncRequest(settings, data);
    try {
      const res = await send(url, init);
      const body = await res.json().catch(() => null);
      if (attempt === 0 && res.status === 503 && body?.error === "unavailable") {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      return { status: res.status, body };
    } catch (error) {
      const timeout =
        init.signal?.aborted || (error instanceof Error && error.name === "TimeoutError");
      return { status: timeout ? 408 : 0, body: null };
    }
  }
}

export function aiProjectResultMessage(status: number, body: unknown): string {
  if (status === 0)
    return "Couldn’t reach Northstar. Check that it’s running, then check Grow before retrying.";
  if (status === 408 || status === 504) return "The sync timed out. Check Grow before retrying.";
  if (status === 404 || status === 405)
    return "Project sync is unavailable. Update and restart Northstar.";
  if (status === 429)
    return "Too many sign-in attempts. Wait a minute, then check your extension key in Options.";
  if (
    status === 409 &&
    body &&
    typeof body === "object" &&
    "error" in body &&
    body.error === "project_removed"
  )
    return "You removed this project. Open Grow and select Track project to add it again.";
  if (status === 503)
    return "Northstar’s project storage is unavailable. Restart Northstar, then try again.";
  if (status === 401 || status === 403) {
    return "Your extension key wasn't accepted. Check it in options.";
  }
  if (status >= 200 && status < 300 && body && typeof body === "object") {
    const b = body as {
      title?: string;
      percent?: number;
      completedItems?: number | null;
      totalItems?: number | null;
    };
    if (
      !("title" in b) ||
      typeof b.title !== "string" ||
      !b.title.trim() ||
      typeof b.percent !== "number" ||
      !Number.isInteger(b.percent) ||
      b.percent < 0 ||
      b.percent > 100 ||
      ("synced" in b && b.synced !== true)
    )
      return "Couldn’t confirm the save. Check Grow before retrying.";
    const name = b.title;
    const pct = `${b.percent}%`;
    const count =
      typeof b.completedItems === "number" && typeof b.totalItems === "number" && b.totalItems > 0
        ? ` (${b.completedItems} of ${b.totalItems})`
        : "";
    return `Synced ${name}: ${pct}${count}.`;
  }
  if (status === 400) return "Open a valid https project page first.";
  return `Couldn’t confirm the save (error ${status}). Check Grow before retrying.`;
}
