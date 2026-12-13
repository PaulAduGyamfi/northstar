// Self-contained classic content script injected ONLY on https://www.udemy.com/course/*/learn/*.
// Zero imports/exports so Chrome runs it cleanly without a bundler. Watches Udemy's course
// player for lecture/section completion changes and notifies the extension service worker.
(() => {
  const COURSE_PATH_RE = /^\/course\/([a-z0-9][a-z0-9-]{0,140})(?:\/|$)/i;
  const DEBOUNCE_MS = 2500;
  const POLL_MS = 30_000;

  function cleanLine(raw: string, maxLen: number): string {
    return raw
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen)
      .trim();
  }

  function parseDurationMinutes(text: string): number | null {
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
    return null;
  }

  function parseProgressPair(text: string): { completed: number; total: number } | null {
    const match = /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\b/i.exec(text);
    if (!match) return null;
    const completed = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || completed > total) {
      return null;
    }
    return { completed, total };
  }

  function readSnapshot() {
    const match = COURSE_PATH_RE.exec(location.pathname);
    const slug = match?.[1]?.toLowerCase();
    if (!slug) return null;

    const titleEl =
      document.querySelector('[data-purpose="course-header-title"]') ??
      document.querySelector('header a[href*="/course/"]') ??
      document.querySelector("h1");
    const rawTitle = (titleEl?.textContent ?? document.title ?? "").replace(
      /\s*[|\-–]\s*Udemy\s*$/i,
      "",
    );
    const title = cleanLine(rawTitle, 200) || slug.replace(/-/g, " ");

    const progressEl =
      document.querySelector('[data-purpose="progress-popover-text"]') ??
      document.querySelector('[data-purpose="course-progress"]');
    const headerProgress = progressEl?.textContent
      ? parseProgressPair(progressEl.textContent)
      : null;

    const selectors = [
      '[data-purpose^="section-panel-"]',
      '[data-purpose="curriculum-section-container"]',
      '[class*="accordion-panel-module--panel"]',
    ];
    let panels: Element[] = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) {
        panels = found;
        break;
      }
    }

    const sections: {
      position: number;
      title: string;
      completedLectures: number;
      totalLectures: number;
      durationMinutes: number | null;
      lectures: { title: string; completed: boolean }[];
    }[] = [];

    for (const panel of panels) {
      if (sections.length >= 100) break;
      const headingEl =
        panel.querySelector('[data-purpose="section-heading"]') ??
        panel.querySelector('[class*="section-title"]') ??
        panel.querySelector("h2, h3, button");
      const headingText = cleanLine(headingEl?.textContent ?? "", 260);
      if (!headingText) continue;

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

      const lectureEls = Array.from(
        panel.querySelectorAll('[data-purpose^="curriculum-item-"], li[class*="curriculum-item"]'),
      );
      const lectures: { title: string; completed: boolean }[] = [];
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
            /completed/i.test(toggle?.getAttribute("aria-label") ?? ""),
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

    const sectionCompleted = sections.reduce((n, s) => n + s.completedLectures, 0);
    const sectionTotal = sections.reduce((n, s) => n + s.totalLectures, 0);
    const totalLectures = Math.max(headerProgress?.total ?? 0, sectionTotal);
    const completedLectures = Math.min(
      totalLectures,
      Math.max(headerProgress?.completed ?? 0, sectionCompleted),
    );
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
      courseUrl: location.href.slice(0, 500),
      title,
      completedLectures,
      totalLectures,
      watchedMinutes,
      totalMinutes,
      sections,
    };
  }

  let lastFingerprint = "";
  let timer: number | undefined;

  function checkAndSend() {
    if (document.visibilityState === "hidden") return;
    const snapshot = readSnapshot();
    if (!snapshot) return;
    const sec = snapshot.sections.map((s) => `${s.completedLectures}/${s.totalLectures}`).join(",");
    const fp = `${snapshot.courseSlug}|${snapshot.completedLectures}/${snapshot.totalLectures}|${sec}`;
    if (fp === lastFingerprint) return;
    lastFingerprint = fp;
    void chrome.runtime.sendMessage({ type: "udemy_progress", snapshot }).catch(() => {
      // Service worker asleep or extension reloaded; next check retries.
      lastFingerprint = "";
    });
  }

  function scheduleCheck() {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(checkAndSend, DEBOUNCE_MS);
  }

  const observer = new MutationObserver(scheduleCheck);
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-checked", "checked"],
    });
  }
  window.setTimeout(checkAndSend, 3000);
  window.setInterval(checkAndSend, POLL_MS);
})();
