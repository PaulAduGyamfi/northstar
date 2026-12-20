import type { Settings } from "./settings.js";

// Pure Udemy course snapshot parsing, request building, and user-facing messages.
// Kept self-contained (zero @northstar/* imports) because the extension compiles directly with
// tsc and ships only dist/*.js to Chrome.

export type UdemyLecture = {
  title: string;
  completed: boolean;
};

export type UdemySection = {
  position: number;
  title: string;
  completedLectures: number;
  totalLectures: number;
  durationMinutes: number | null;
  lectures: UdemyLecture[];
};

export type UdemySnapshot = {
  courseSlug: string;
  courseUrl: string;
  title: string;
  completedLectures: number;
  totalLectures: number;
  watchedMinutes: number | null;
  totalMinutes: number | null;
  sections: UdemySection[];
};

export const UDEMY_SYNC_TIMEOUT_MS = 30_000;
const COURSE_PATH_RE = /^\/course\/([a-z0-9][a-z0-9-]{0,140})(?:\/|$)/i;

export function udemySlugFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password)
      return null;
    if (parsed.hostname !== "www.udemy.com" && parsed.hostname !== "udemy.com") return null;
    const match = COURSE_PATH_RE.exec(parsed.pathname);
    return match?.[1] ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function isUdemyCourseUrl(rawUrl: string | undefined): boolean {
  return udemySlugFromUrl(rawUrl) !== null;
}

// Parses Udemy duration formats: "1hr 20min", "45min", "2h 5m", "12:30", "1:05:00".
export function parseDurationMinutes(text: string): number | null {
  const hrMin = /(\d+)\s*h(?:r|rs|our|ours)?\s*(?:(\d+)\s*m(?:in|ins)?)?/i.exec(text);
  if (hrMin) {
    const h = Number(hrMin[1] ?? 0);
    const m = Number(hrMin[2] ?? 0);
    if (Number.isFinite(h) && Number.isFinite(m) && h + m > 0) return h * 60 + m;
  }
  const minOnly = /(\d+)\s*m(?:in|ins|inute|inutes)\b/i.exec(text);
  if (minOnly) {
    const m = Number(minOnly[1] ?? 0);
    if (Number.isFinite(m) && m > 0) return m;
  }
  const hms = /\b(\d+):(\d{2}):(\d{2})\b/.exec(text);
  if (hms) {
    const total = Number(hms[1]) * 60 + Number(hms[2]) + (Number(hms[3]) >= 30 ? 1 : 0);
    if (total > 0) return total;
  }
  const ms = /\b(\d+):(\d{2})\b/.exec(text);
  if (ms) {
    const total = Number(ms[1]) + (Number(ms[2]) >= 30 ? 1 : 0);
    if (total > 0) return total;
  }
  return null;
}

// Parses "12 / 15", "12 of 15", "12/15 complete".
export function parseProgressPair(text: string): { completed: number; total: number } | null {
  const match = /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\b/i.exec(text);
  if (!match) return null;
  const completed = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || completed > total) {
    return null;
  }
  return { completed, total };
}

function cleanLine(raw: string, maxLen: number): string {
  return raw
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
}

// Extracts a UdemySnapshot from a Udemy course DOM (testable in Node/jsdom as well as Chrome).
export function readUdemyCourseFromDom(doc: Document, pageUrl: string): UdemySnapshot | null {
  const slug = udemySlugFromUrl(pageUrl);
  if (!slug) return null;

  const titleEl =
    doc.querySelector('[data-purpose="course-header-title"]') ??
    doc.querySelector('header a[href*="/course/"]') ??
    doc.querySelector("h1");
  const rawTitle = (titleEl?.textContent ?? doc.title ?? "").replace(/\s*[|\-–]\s*Udemy\s*$/i, "");
  const title = cleanLine(rawTitle, 200) || slug.replace(/-/g, " ");

  // Overall progress in the player header (when visible).
  const progressEl =
    doc.querySelector('[data-purpose="progress-popover-text"]') ??
    doc.querySelector('[data-purpose="course-progress"]');
  const headerProgress = progressEl?.textContent ? parseProgressPair(progressEl.textContent) : null;

  // Curriculum section panels in the sidebar or overview.
  const panelSelectors = [
    '[data-purpose^="section-panel-"]',
    '[data-purpose="curriculum-section-container"]',
    '[class*="accordion-panel-module--panel"]',
  ];
  let panels: Element[] = [];
  for (const sel of panelSelectors) {
    const found = Array.from(doc.querySelectorAll(sel));
    if (found.length > 0) {
      panels = found;
      break;
    }
  }

  const sections: UdemySection[] = [];
  for (const panel of panels) {
    if (sections.length >= 100) break;
    const headingEl =
      panel.querySelector('[data-purpose="section-heading"]') ??
      panel.querySelector('[class*="section-title"]') ??
      panel.querySelector("h2, h3, button");
    const headingText = cleanLine(headingEl?.textContent ?? "", 260);
    if (!headingText) continue;

    // Strip trailing "12 / 15 | 45min" metadata from section titles if combined inside one heading.
    const cleanSectionTitle =
      cleanLine(
        headingText.replace(/\b\d+\s*(?:\/|of)\s*\d+.*$/i, "").replace(/\|\s*\d+.*$/i, ""),
        200,
      ) || cleanLine(headingText, 200);

    const metaText =
      panel.querySelector('[data-purpose="section-duration"]')?.textContent ??
      panel.querySelector('[data-purpose="section-progress"]')?.textContent ??
      panel.querySelector("button")?.textContent ??
      headingText;

    const pair = parseProgressPair(metaText);
    const durationMinutes = parseDurationMinutes(metaText);

    // Lecture rows (present when a section is expanded).
    const lectureEls = Array.from(
      panel.querySelectorAll('[data-purpose^="curriculum-item-"], li[class*="curriculum-item"]'),
    );
    const lectures: UdemyLecture[] = [];
    for (const item of lectureEls) {
      if (lectures.length >= 60) break;
      const itemTitleEl =
        item.querySelector('[data-purpose="item-title"]') ??
        item.querySelector('[class*="item-link"]') ??
        item;
      const itemTitle = cleanLine(itemTitleEl.textContent ?? "", 200);
      if (!itemTitle) continue;
      const checkbox = item.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
      const toggle = item.querySelector('[data-purpose="progress-toggle-button"]');
      const completed = Boolean(
        checkbox?.checked ||
          toggle?.getAttribute("aria-checked") === "true" ||
          /^completed$/i.test(toggle?.getAttribute("aria-label") ?? ""),
      );
      lectures.push({ title: itemTitle, completed });
    }

    const totalLectures = pair?.total ?? lectures.length;
    const completedLectures = Math.min(
      totalLectures,
      pair?.completed ?? lectures.filter((l) => l.completed).length,
    );
    if (totalLectures === 0 && lectures.length === 0) continue;

    sections.push({
      position: sections.length,
      title: cleanSectionTitle,
      completedLectures,
      totalLectures,
      durationMinutes,
      lectures,
    });
  }

  const sectionCompleted = sections.reduce((sum, s) => sum + s.completedLectures, 0);
  const sectionTotal = sections.reduce((sum, s) => sum + s.totalLectures, 0);
  const totalLectures = Math.max(headerProgress?.total ?? 0, sectionTotal);
  const completedLectures = Math.min(
    totalLectures,
    Math.max(headerProgress?.completed ?? 0, sectionCompleted),
  );

  // Don't sync empty shells before Udemy's React player has finished mounting.
  if (totalLectures === 0 && sections.length === 0) return null;

  let totalMinutes: number | null = null;
  let watchedMinutes: number | null = null;
  let durationSum = 0;
  let watchedSum = 0;
  let anyDuration = false;
  for (const s of sections) {
    if (s.durationMinutes !== null && s.durationMinutes > 0) {
      anyDuration = true;
      durationSum += s.durationMinutes;
      if (s.totalLectures > 0) {
        watchedSum += (s.durationMinutes * s.completedLectures) / s.totalLectures;
      }
    }
  }
  if (anyDuration) {
    totalMinutes = durationSum;
    watchedMinutes = Math.min(durationSum, Math.round(watchedSum));
  }

  return {
    courseSlug: slug,
    courseUrl: pageUrl.slice(0, 500),
    title,
    completedLectures,
    totalLectures,
    watchedMinutes,
    totalMinutes,
    sections,
  };
}

// Fingerprint for deduplicating automatic background syncs when nothing changed.
export function udemyFingerprint(snapshot: UdemySnapshot): string {
  const sec = snapshot.sections.map((s) => `${s.completedLectures}/${s.totalLectures}`).join(",");
  return `${snapshot.courseSlug}|${snapshot.completedLectures}/${snapshot.totalLectures}|${sec}`;
}

export function udemySyncRequest(
  settings: Settings,
  snapshot: UdemySnapshot,
): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/growth/udemy-sync`,
    init: {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(UDEMY_SYNC_TIMEOUT_MS),
    },
  };
}

export function udemyResultMessage(status: number, body: unknown): string {
  if (status === 0) return "Northstar isn't running right now.";
  if (status === 401 || status === 403) {
    return "Your extension key wasn't accepted. Check it in options.";
  }
  if (status >= 200 && status < 300 && body && typeof body === "object") {
    const b = body as {
      percent?: number;
      completedLectures?: number;
      totalLectures?: number;
      newSkills?: number;
    };
    const pct = typeof b.percent === "number" ? `${b.percent}%` : "updated";
    const lectures =
      typeof b.completedLectures === "number" && typeof b.totalLectures === "number"
        ? ` (${b.completedLectures} of ${b.totalLectures} lectures)`
        : "";
    const skills =
      typeof b.newSkills === "number" && b.newSkills > 0
        ? ` Found ${b.newSkills} new ${b.newSkills === 1 ? "skill" : "skills"} to review on Grow.`
        : "";
    return `Synced: ${pct}${lectures}.${skills}`;
  }
  if (status === 400) return "Couldn't read course progress from this page.";
  return "Northstar couldn't save this course right now.";
}
