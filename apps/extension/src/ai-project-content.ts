// Self-contained classic content script injected ONLY on Claude Artifact pages and their
// rendered artifact iframes (claude.ai/artifact/*, *.claudeusercontent.com/*, *.claude.site/*).
// Zero imports/exports so Chrome runs it cleanly without a bundler.
(() => {
  const DEBOUNCE_MS = 1500;
  const POLL_MS = 15_000;
  const GENERIC = new Set(["claude", "claude artifact", "artifact"]);

  function cleanText(raw: string | null | undefined, maxLen: number): string | null {
    if (!raw) return null;
    const text = raw
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s*[|\-–·]\s*Claude\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen)
      .trim();
    if (text.length < 2) return null;
    if (GENERIC.has(text.toLowerCase())) return null;
    return text;
  }

  function readTitle(): string | null {
    const selectors = [
      "main h1",
      "h1",
      '[data-testid*="artifact"] h1',
      '[data-testid*="artifact"] h2',
      '[data-testid*="title"]',
      "header h1",
      "header h2",
      "h2",
    ];
    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const el of nodes) {
        const text = cleanText(el.textContent, 120);
        if (text) return text;
      }
    }
    return cleanText(document.title, 120);
  }

  function readProgress(): {
    completedItems: number | null;
    totalItems: number | null;
    percent: number | null;
  } {
    // 1) Interactive checkboxes (standard <input type="checkbox"> and ARIA [role="checkbox"]).
    const nativeBoxes = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    );
    const ariaBoxes = Array.from(document.querySelectorAll('[role="checkbox"]')).filter(
      (el) => !el.querySelector('input[type="checkbox"]'),
    );
    const totalBoxes = nativeBoxes.length + ariaBoxes.length;
    if (totalBoxes >= 1) {
      let done = 0;
      for (const box of nativeBoxes) {
        if (box.checked) done += 1;
      }
      for (const box of ariaBoxes) {
        if (box.getAttribute("aria-checked") === "true") done += 1;
      }
      return {
        completedItems: done,
        totalItems: totalBoxes,
        percent: Math.round((done / totalBoxes) * 100),
      };
    }

    // 2) Custom data-completed / data-done / data-checked items (>= 2 items).
    const trackedNodes = Array.from(
      document.querySelectorAll("[data-completed], [data-done], [data-checked]"),
    );
    if (trackedNodes.length >= 2) {
      let done = 0;
      for (const el of trackedNodes) {
        if (
          el.getAttribute("data-completed") === "true" ||
          el.getAttribute("data-done") === "true" ||
          el.getAttribute("data-checked") === "true"
        ) {
          done += 1;
        }
      }
      return {
        completedItems: done,
        totalItems: trackedNodes.length,
        percent: Math.round((done / trackedNodes.length) * 100),
      };
    }

    // 3) Native <progress> or ARIA [role="progressbar"].
    const progressEl = document.querySelector<HTMLProgressElement>("progress[max]");
    if (progressEl && progressEl.max > 0) {
      const pct = Math.min(100, Math.max(0, Math.round((progressEl.value / progressEl.max) * 100)));
      return { completedItems: null, totalItems: null, percent: pct };
    }
    const ariaBar = document.querySelector('[role="progressbar"][aria-valuenow]');
    if (ariaBar) {
      const now = Number(ariaBar.getAttribute("aria-valuenow"));
      const max = Number(ariaBar.getAttribute("aria-valuemax") ?? "100");
      if (Number.isFinite(now) && Number.isFinite(max) && max > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((now / max) * 100)));
        return { completedItems: null, totalItems: null, percent: pct };
      }
    }

    // 4) Explicit "X / Y done" or "XX% complete" text indicators in progress badges/headers.
    const hintEls = Array.from(
      document.querySelectorAll(
        '[class*="progress" i], [class*="percent" i], [class*="complete" i], [class*="stat" i], [class*="summary" i], header, h1, h2, h3, span, p',
      ),
    ).slice(0, 250);
    for (const el of hintEls) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 80) continue;
      const pair =
        /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\s*(?:done|completed?|finished|checked|items?|tasks?|steps?|topics?|modules?|lessons?)\b/i.exec(
          text,
        );
      if (pair) {
        const completed = Number(pair[1]);
        const total = Number(pair[2]);
        if (total > 0 && completed <= total) {
          return {
            completedItems: completed,
            totalItems: total,
            percent: Math.round((completed / total) * 100),
          };
        }
      }
    }
    for (const el of hintEls) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 50) continue;
      const pct = /\b(\d{1,3})\s*%\s*(?:done|complete|completed|progress)?\b/i.exec(text);
      if (pct && (/progress|complete|done|%/i.test(text) || text.length <= 6)) {
        const value = Number(pct[1]);
        if (value >= 0 && value <= 100) {
          return { completedItems: null, totalItems: null, percent: value };
        }
      }
    }

    return { completedItems: null, totalItems: null, percent: null };
  }

  let lastSig = "";
  let timer: number | undefined;
  const isTop = window === window.top;

  function checkAndSend() {
    if (document.visibilityState === "hidden") return;
    const title = readTitle();
    const progress = readProgress();
    if (!isTop && title === null && progress.totalItems === null && progress.percent === null) {
      return;
    }
    const sig = `${isTop}|${title ?? ""}|${progress.completedItems ?? "n"}/${progress.totalItems ?? "n"}|${progress.percent ?? "n"}`;
    if (sig === lastSig) return;
    lastSig = sig;
    void chrome.runtime
      .sendMessage({
        type: "ai_project_frame",
        frame: {
          isTop,
          title,
          completedItems: progress.completedItems,
          totalItems: progress.totalItems,
          percent: progress.percent,
        },
      })
      .then((reply) => {
        if (
          lastSig === sig &&
          reply &&
          typeof reply === "object" &&
          "retry" in reply &&
          reply.retry === true
        )
          lastSig = "";
      })
      .catch(() => {
        if (lastSig === sig) lastSig = "";
      });
  }

  function schedule() {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(checkAndSend, DEBOUNCE_MS);
  }

  const observer = new MutationObserver(schedule);
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-checked", "aria-valuenow", "checked", "data-completed", "data-done"],
    });
  }
  document.addEventListener("change", schedule, true);
  document.addEventListener("click", schedule, true);
  window.setTimeout(checkAndSend, 2000);
  window.setInterval(checkAndSend, POLL_MS);
})();
