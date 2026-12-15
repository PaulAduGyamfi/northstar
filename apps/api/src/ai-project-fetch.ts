import { type FetchDeps, safeFetch } from "@northstar/sources";

// Best-effort, SSRF-safe HTML reader for public AI project links (GitHub repos, static roadmaps,
// hosted web apps). Uses @northstar/sources's safeFetch (public DNS IPs only, size/redirect cap)
// and never bypasses anti-bot challenges or logins — browser-rendered pages like Claude Artifacts
// sync live name and progress through the Chrome extension instead.

export type LinkSnapshot = {
  title: string | null;
  completedItems: number | null;
  totalItems: number | null;
  percent: number | null;
};

const BLOCKED_TITLES = new Set([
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
  "just a moment...",
  "attention required",
  "sign in",
  "log in",
  "access denied",
  "403 forbidden",
  "404 not found",
]);

function decodeEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function cleanTitle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = decodeEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s*[|\-–·]\s*(Claude|ChatGPT|Gemini|v0|Bolt|Lovable|Replit|GitHub)\s*$/i, "")
    .replace(/^GitHub\s*[-–:]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  if (text.length < 2) return null;
  if (BLOCKED_TITLES.has(text.toLowerCase())) return null;
  return text;
}

export function parseProjectHtml(html: string): LinkSnapshot {
  // 1) Title: og:title, twitter:title, <title>, then <h1>.
  let title: string | null = null;
  const titlePatterns = [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
    /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i,
    /<title[^>]*>([\s\S]*?)<\/title>/i,
    /<h1[^>]*>([\s\S]*?)<\/h1>/i,
  ];
  for (const re of titlePatterns) {
    const match = re.exec(html);
    const candidate = cleanTitle(match?.[1]);
    if (candidate) {
      title = candidate;
      break;
    }
  }

  // Strip scripts and styles before scanning for rendered progress markers.
  const body = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");

  // 2) HTML checkboxes (including GitHub README task lists).
  const checkboxes = [...body.matchAll(/<input\b[^>]*type=["']checkbox["'][^>]*>/gi)];
  if (checkboxes.length >= 1) {
    let done = 0;
    for (const m of checkboxes) {
      if (/\bchecked\b/i.test(m[0])) done += 1;
    }
    return {
      title,
      completedItems: done,
      totalItems: checkboxes.length,
      percent: Math.round((done / checkboxes.length) * 100),
    };
  }

  // 3) Native <progress value="X" max="Y">.
  const prog = /<progress\b([^>]*)>/i.exec(body);
  if (prog?.[1]) {
    const val = /\bvalue=["']?(\d+(?:\.\d+)?)/i.exec(prog[1]);
    const max = /\bmax=["']?(\d+(?:\.\d+)?)/i.exec(prog[1]);
    if (val && max) {
      const v = Number(val[1]);
      const m = Number(max[1]);
      if (Number.isFinite(v) && Number.isFinite(m) && m > 0) {
        return {
          title,
          completedItems: null,
          totalItems: null,
          percent: Math.min(100, Math.max(0, Math.round((v / m) * 100))),
        };
      }
    }
  }

  // 4) Explicit text progress ("6 of 12 done", "6 / 12 completed", "50% complete").
  const plain = decodeEntities(body.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  const pair =
    /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\s*(?:done|completed?|finished|checked|items?|tasks?|steps?|modules?|lessons?)\b/i.exec(
      plain,
    );
  if (pair) {
    const completed = Number(pair[1]);
    const total = Number(pair[2]);
    if (total > 0 && completed <= total) {
      return {
        title,
        completedItems: completed,
        totalItems: total,
        percent: Math.round((completed / total) * 100),
      };
    }
  }

  const pct = /\b(\d{1,3})\s*%\s*(?:done|complete|completed|progress)\b/i.exec(plain);
  if (pct) {
    const value = Number(pct[1]);
    if (value >= 0 && value <= 100) {
      return { title, completedItems: null, totalItems: null, percent: value };
    }
  }

  return { title, completedItems: null, totalItems: null, percent: null };
}

export async function fetchProjectFromLink(
  url: string,
  deps: FetchDeps,
): Promise<LinkSnapshot | null> {
  try {
    const res = await safeFetch(deps, url, { maxBytes: 256 * 1024 });
    if (res.status < 200 || res.status >= 300) return null;
    if (!res.body || !/<html|<head|<title|<h1|<meta/i.test(res.body)) return null;
    const parsed = parseProjectHtml(res.body);
    if (new URL(url).hostname === "github.com")
      return { title: parsed.title, completedItems: null, totalItems: null, percent: null };
    if (parsed.title === null && parsed.totalItems === null && parsed.percent === null) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
