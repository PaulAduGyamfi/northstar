import { fillByLabel, type LabelFillResult } from "./by-hand.js";
import { captureRequest, type Page, pageCapture, resultMessage } from "./capture.js";
import {
  cardsToSend,
  foundWords,
  type JobCard,
  listErrorMessage,
  listMessage,
  listPageAllowed,
  listRequest,
  PROHIBITED_LIST_WORDS,
  readJobCards,
  SAVING_WORDS,
} from "./cards.js";
import { type FillResult, fillForm } from "./prefill.js";
import { runPrefill } from "./prefill-run.js";
import { checkSettings, DEFAULT_API_ORIGIN } from "./settings.js";
import {
  isUdemyCourseUrl,
  type UdemySnapshot,
  udemyResultMessage,
  udemySyncRequest,
} from "./udemy.js";

// The popup's "Save to Northstar" button (NS-128). Nothing runs until Paul clicks it; then
// activeTab lets this read the one page he is looking at, once.

// Runs inside the page. Chrome serialises it, so it must use nothing from this module.
function readPage(): Page {
  // biome-ignore lint/performance/useDomNodeTextContent: innerText is the text Paul sees; textContent would add hidden elements and script contents.
  const text = document.body?.innerText ?? "";
  return { url: location.href, title: document.title, text };
}

const button = document.getElementById("save") as HTMLButtonElement;
const status = document.getElementById("status") as HTMLParagraphElement;
const show = (message: string) => {
  status.textContent = message;
};

async function readSettings() {
  const stored = await chrome.storage.local.get(["apiOrigin", "token"]);
  return checkSettings({
    apiOrigin: String(stored.apiOrigin ?? DEFAULT_API_ORIGIN),
    token: String(stored.token ?? ""),
  });
}

async function save(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) return show(`${checked.message} Open the extension's options.`);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return show("There is no page to save.");
  let page: Page | null = null;
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPage,
    });
    page = injected?.result ? pageCapture(injected.result) : null;
  } catch {
    // Chrome refuses its own pages and the Web Store; nothing is read there.
  }
  if (page === null) return show("This page can't be saved.");

  const { url, init } = captureRequest(checked.settings, page);
  try {
    const res = await fetch(url, init);
    show(resultMessage(res.status, await res.json().catch(() => null)));
  } catch {
    show(resultMessage(0, null));
  }
}

button.addEventListener("click", () => {
  button.disabled = true;
  show("Saving…");
  void save().finally(() => {
    button.disabled = false;
  });
});

// "Fill this form" (NS-192 slice 4, ADR-0030): the pasted code goes to runPrefill and is cleared
// from the field at once. It lives only in this popup's memory, never in storage or a URL.
const codeInput = document.getElementById("code") as HTMLInputElement;
const fillButton = document.getElementById("fill") as HTMLButtonElement;
const fillStatus = document.getElementById("fill-status") as HTMLParagraphElement;

fillButton.addEventListener("click", () => {
  const code = codeInput.value;
  codeInput.value = "";
  fillButton.disabled = true;
  fillStatus.textContent = "Filling…";
  void runPrefill(code, {
    settings: readSettings,
    fetch: (url, init) => fetch(url, init),
    activeTab: async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0],
    inject: async (tabId, fills, at) => {
      // The tab's main frame only: an embedded frame never receives Paul's details.
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: fillForm,
        args: [fills, null, at],
      });
      return (injected?.result as FillResult | undefined) ?? null;
    },
    // A site Paul applies to himself (NS-402): fields matched by label, main frame only.
    injectByLabel: async (tabId, entries, at) => {
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: fillByLabel,
        args: [entries, at, null, null],
      });
      return (injected?.result as LabelFillResult | undefined) ?? null;
    },
  })
    .then((message) => {
      fillStatus.textContent = message;
    })
    // runPrefill answers every refusal itself; this is the last word if Chrome throws anyway.
    .catch(() => {
      fillStatus.textContent = "Northstar couldn't pre-fill this form.";
    })
    .finally(() => {
      fillButton.disabled = false;
    });
});

// "Save every job on this page" (NS-329). The first click reads the page in Paul's tab once, as
// it is, and shows how many jobs it found; the second click saves those. The cards live only in
// this popup's memory, and nothing runs on the page until he clicks.
const listButton = document.getElementById("save-list") as HTMLButtonElement;
const listStatus = document.getElementById("list-status") as HTMLParagraphElement;
let found: JobCard[] = [];

async function findJobs(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let cards: JobCard[] = [];
  if (!listPageAllowed(tab?.url)) {
    found = [];
    listStatus.textContent = PROHIBITED_LIST_WORDS;
    return;
  }
  if (tab?.id !== undefined) {
    try {
      // The tab's main frame only: a list inside an embedded frame isn't read.
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: readJobCards,
        // No stand-in page: the reader uses the tab's own document and address.
        args: [null, null],
      });
      cards = cardsToSend(injected?.result);
    } catch {
      // Chrome refuses its own pages and the Web Store; nothing is read there.
    }
  }
  found = cards;
  const words = foundWords(cards.length);
  listButton.textContent = words.button;
  listStatus.textContent = words.line;
}

async function saveJobs(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) {
    listStatus.textContent = `${checked.message} Open the extension's options.`;
    return;
  }
  const cards = found;
  found = [];
  listButton.textContent = "Save every job on this page";
  const { url, init } = listRequest(checked.settings, cards);
  try {
    const res = await fetch(url, init);
    listStatus.textContent = listMessage(res.status, await res.json().catch(() => null));
  } catch (error) {
    listStatus.textContent = listErrorMessage(error);
  }
}

listButton.addEventListener("click", () => {
  const saving = found.length > 0;
  listButton.disabled = true;
  listStatus.textContent = saving ? SAVING_WORDS : "Looking for jobs…";
  void (saving ? saveJobs() : findJobs())
    .catch(() => {
      listStatus.textContent = "Northstar couldn't read this page.";
    })
    .finally(() => {
      listButton.disabled = false;
    });
});

// Self-contained DOM reader injected on manual "Sync Udemy course" click.
function readUdemyPage(): UdemySnapshot | null {
  const pathMatch = /^\/course\/([a-z0-9][a-z0-9-]{0,140})(?:\/|$)/i.exec(location.pathname);
  const slug = pathMatch?.[1]?.toLowerCase();
  if (!slug) return null;

  const clean = (raw: string, maxLen: number) =>
    raw
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen)
      .trim();

  const parseDur = (text: string): number | null => {
    const hm = /(\d+)\s*h(?:r|rs|our|ours)?\s*(?:(\d+)\s*m(?:in|ins)?)?/i.exec(text);
    if (hm) {
      const total = Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0);
      if (total > 0) return total;
    }
    const m = /(\d+)\s*m(?:in|ins|inute|inutes)\b/i.exec(text);
    if (m && Number(m[1]) > 0) return Number(m[1]);
    return null;
  };

  const parsePair = (text: string): { completed: number; total: number } | null => {
    const pair = /\b(\d{1,4})\s*(?:\/|of)\s*(\d{1,4})\b/i.exec(text);
    if (!pair) return null;
    const completed = Number(pair[1]);
    const total = Number(pair[2]);
    return total > 0 && completed <= total ? { completed, total } : null;
  };

  const titleEl =
    document.querySelector('[data-purpose="course-header-title"]') ??
    document.querySelector('header a[href*="/course/"]') ??
    document.querySelector("h1");
  const rawTitle = (titleEl?.textContent ?? document.title ?? "").replace(
    /\s*[|\-–]\s*Udemy\s*$/i,
    "",
  );
  const title = clean(rawTitle, 200) || slug.replace(/-/g, " ");

  const progressEl =
    document.querySelector('[data-purpose="progress-popover-text"]') ??
    document.querySelector('[data-purpose="course-progress"]');
  const headerProgress = progressEl?.textContent ? parsePair(progressEl.textContent) : null;

  let panels: Element[] = [];
  for (const sel of [
    '[data-purpose^="section-panel-"]',
    '[data-purpose="curriculum-section-container"]',
    '[class*="accordion-panel-module--panel"]',
  ]) {
    const matches = Array.from(document.querySelectorAll(sel));
    if (matches.length > 0) {
      panels = matches;
      break;
    }
  }

  const sections: UdemySnapshot["sections"] = [];
  for (const panel of panels) {
    if (sections.length >= 100) break;
    const headingEl =
      panel.querySelector('[data-purpose="section-heading"]') ??
      panel.querySelector('[class*="section-title"]') ??
      panel.querySelector("h2, h3, button");
    const headingText = clean(headingEl?.textContent ?? "", 260);
    if (!headingText) continue;
    const sectionTitle =
      clean(
        headingText.replace(/\b\d+\s*(?:\/|of)\s*\d+.*$/i, "").replace(/\|\s*\d+.*$/i, ""),
        200,
      ) || clean(headingText, 200);
    const metaText =
      panel.querySelector('[data-purpose="section-duration"]')?.textContent ??
      panel.querySelector('[data-purpose="section-progress"]')?.textContent ??
      panel.querySelector("button")?.textContent ??
      headingText;
    const pair = parsePair(metaText);
    const durationMinutes = parseDur(metaText);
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
      const itemTitle = clean(itemTitleEl.textContent ?? "", 200);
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
      title: sectionTitle,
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

  return {
    courseSlug: slug,
    courseUrl: location.href.slice(0, 500),
    title,
    completedLectures,
    totalLectures,
    watchedMinutes: anyDuration ? Math.min(durationSum, Math.round(watchedSum)) : null,
    totalMinutes: anyDuration ? durationSum : null,
    sections,
  };
}

const udemyButton = document.getElementById("sync-udemy") as HTMLButtonElement;
const udemyStatus = document.getElementById("udemy-status") as HTMLParagraphElement;

async function syncUdemy(): Promise<void> {
  const checked = await readSettings();
  if (!checked.ok) {
    udemyStatus.textContent = `${checked.message} Open the extension's options.`;
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !isUdemyCourseUrl(tab.url)) {
    udemyStatus.textContent = "Open a Udemy course page first.";
    return;
  }
  let snapshot: UdemySnapshot | null = null;
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: readUdemyPage,
      args: [],
    });
    snapshot = injected?.result ?? null;
  } catch {
    // Chrome refused the page; handled below.
  }
  if (!snapshot) {
    udemyStatus.textContent =
      "Couldn't read course progress yet. Open Course content and try again.";
    return;
  }
  const { url, init } = udemySyncRequest(checked.settings, snapshot);
  try {
    const res = await fetch(url, init);
    udemyStatus.textContent = udemyResultMessage(res.status, await res.json().catch(() => null));
  } catch {
    udemyStatus.textContent = udemyResultMessage(0, null);
  }
}

udemyButton.addEventListener("click", () => {
  udemyButton.disabled = true;
  udemyStatus.textContent = "Syncing course…";
  void syncUdemy()
    .catch(() => {
      udemyStatus.textContent = "Northstar couldn't sync this course right now.";
    })
    .finally(() => {
      udemyButton.disabled = false;
    });
});
